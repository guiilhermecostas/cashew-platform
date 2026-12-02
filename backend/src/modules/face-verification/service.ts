import { rm } from 'node:fs/promises';
import {
  FACE_COUNTRY,
  FACE_LIMITS,
  FACE_CHECK,
  FACE_STEPS,
  FACE_TOKEN_RE,
  FACE_VIDEO_MIME,
  FaceMetaSchema,
  PRIVACY_VERSION,
  type FaceMeta,
  type FaceSessionDto,
} from '@cashew/shared';
import type { AuditActor } from '../../lib/audit.js';
import type { Ctx } from '../../lib/context.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { faceVerificationMail } from '../../lib/face-verification-mails.js';
import type { AccountRow } from '../../lib/session.js';
import { storagePath } from '../kyc/documents.js';
import { at, iso, rowsOfApplication, COLUMNS, type FaceRow } from './state.js';
import { sniffVideo, storeVideo } from './video.js';

/**
 * Face verification (ADR-0031, docs/face-verification.md): sending the e-mail, opening the link, taking the recording, erasing it. What a verification looks
 * like to the screens is in ./state.ts. The routes only translate HTTP.
 *
 * One row of `face_verifications` per e-mail. The token in the link is 32 random bytes; only its SHA-256 is stored. A new e-mail supersedes the older link. A
 * recording belongs to one link and succeeds once. "Expired" is computed from `expires_at` on every call, never stored.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// ── sending the e-mail ──────────────────────────────────────────────────────────────────────────────────────────────
export interface SendOptions {
  accountId: string;
  /**
   * `submit`: the application was just submitted (a fresh start); `merchant` / `staff`: a new e-mail for the current application, or, on an approved
   * account whose withdrawals are on hold, for the re-verification; `recheck`: staff ask an APPROVED account for a new verification (ADR-0036): the hold
   * that stops money leaving is put on in the same transaction as the link, so there is never a hold without a link nor a link without its hold.
   */
  via: 'submit' | 'merchant' | 'staff' | 'recheck';
  /** Whose address gets the e-mail. Default: the person who got the previous one, else the account's owner. */
  userId?: string;
  actor: AuditActor;
  staffId?: string;
  now?: number;
}

const tooMany = (message: string, retryAfterSeconds: number) =>
  new AppError('rate_limited', message, 429, undefined, { 'retry-after': String(Math.max(1, Math.ceil(retryAfterSeconds))) });

/** `a•••@example.com`: enough to recognise the mailbox, never enough to write to it. */
export function maskAddress(address: string): string {
  const at = address.lastIndexOf('@');
  return at < 1 ? '••••' : `${address[0]}•••${address.slice(at)}`;
}

/**
 * Creates a verification (the previous live link stops working) and e-mails the link. The limits are checked under the account's row lock, so two requests
 * cannot both slip under them. A transport failure ends the new link at once (nobody holds it) and is reported as 502.
 */
export async function sendFaceLink(ctx: Ctx, o: SendOptions): Promise<void> {
  const now = o.now ?? Date.now();
  if (!ctx.env.faceVerification) throw new AppError('face_unavailable', 'The face verification is not available.', 409);
  const token = randomToken(32);
  const id = newId('fv');
  const { to, accountId, purpose } = await ctx.db.tx(async () => {
    const a = await ctx.db.one<AccountRow>('SELECT * FROM accounts WHERE id = ? FOR UPDATE', o.accountId);
    if (!a) throw Errors.notFound();
    if (a.kyc_country !== FACE_COUNTRY)
      throw new AppError('face_unavailable', 'The face verification does not apply to this account.', 409);
    // Which verification is this: the application's own, or a re-verification of an approved account.
    let purpose: FaceRow['purpose'] = 'kyc';
    if (o.via === 'recheck') {
      if (a.kyc_status !== 'approved')
        throw new AppError('kyc_invalid_state', 'Only an approved account can be asked for a new face verification.', 409);
      if (a.face_hold_at) throw new AppError('conflict', 'A face verification was already requested for this account.', 409);
      if (!o.staffId) throw new Error('A re-verification is requested by a staff member');
      purpose = 'recheck';
    } else if (a.kyc_status === 'approved' && a.face_hold_at) {
      purpose = 'recheck'; // a new e-mail for the re-verification that is under way
    } else if (a.kyc_status !== 'pending_review') {
      throw new AppError('kyc_invalid_state', 'The verification is not waiting for review.', 409);
    }
    const current = (await rowsOfApplication(ctx, a))[0] ?? null;
    // A staff request starts a NEW re-verification (the earlier recording is history), so only an e-mail ABOUT the current one can find it already recorded.
    if (o.via !== 'submit' && o.via !== 'recheck' && current?.status === 'recorded' && current.purpose === purpose)
      throw new AppError('face_already_recorded', 'The face verification was already recorded.', 409);

    // The person: given, else the one who got the last e-mail, else the owner of the account.
    const userId = o.userId ?? (o.via === 'recheck' ? undefined : current?.user_id);
    const user = userId
      ? await ctx.db.one<{ id: string; email: string; first_name: string }>(
          'SELECT id, email, first_name FROM users WHERE id = ? AND account_id = ? AND disabled_at IS NULL',
          userId,
          a.id,
        )
      : await ctx.db.one<{ id: string; email: string; first_name: string }>(
          "SELECT id, email, first_name FROM users WHERE account_id = ? AND team_role = 'owner' AND disabled_at IS NULL ORDER BY created_at LIMIT 1",
          a.id,
        );
    if (!user || !user.email.includes('@'))
      throw new AppError('face_unavailable', 'There is no e-mail address on file to send the link to.', 409);

    const last = (
      await ctx.db.one<{ created_at: string }>('SELECT max(created_at) AS created_at FROM face_verifications WHERE account_id = ?', a.id)
    )?.created_at;
    // A new submission starts fresh: the first e-mail of an application never waits for the cooldown of the previous one. Nor does a staff member's request
    // for a re-verification (a deliberate act behind a fresh authenticator code, not a button anyone can press again and again); the hourly limit still counts it.
    if (o.via !== 'submit' && o.via !== 'recheck' && last) {
      const wait = at(last) + FACE_LIMITS.resendCooldownSeconds * 1000 - now;
      if (wait > 0) throw tooMany('Please wait a moment before asking for another e-mail.', wait / 1000);
    }
    const perHour = Number(
      (await ctx.db.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM face_verifications WHERE account_id = ? AND created_at > ?',
        a.id,
        iso(now - HOUR),
      ))!.n,
    );
    if (perHour >= FACE_LIMITS.maxSendsPerHour)
      throw tooMany('Too many e-mails were sent for this application. Please try again in a while.', HOUR / 1000);

    // The older link stops working (on a new submission the older recording is history: only the latest verification counts; a re-verification replaces
    // the previous RE-verification's recording, never the application's own).
    const ended =
      o.via === 'submit'
        ? "status IN ('sent','opened','recorded')"
        : o.via === 'recheck'
          ? "(status IN ('sent','opened') OR (status = 'recorded' AND purpose = 'recheck'))"
          : "status IN ('sent','opened')";
    await ctx.db.run(`UPDATE face_verifications SET status = 'superseded' WHERE account_id = ? AND ${ended}`, a.id);
    // The hold goes on BEFORE the row (the database refuses a re-verification row for an account without it) and in this same transaction.
    if (o.via === 'recheck')
      await ctx.db.run('UPDATE accounts SET face_hold_at = ?, face_hold_by = ? WHERE id = ?', iso(now), o.staffId!, a.id);
    await ctx.db.run(
      `INSERT INTO face_verifications (id, account_id, user_id, purpose, email_masked, token_hash, status, created_at, expires_at) VALUES (?,?,?,?,?,?,'sent',?,?)`,
      id,
      a.id,
      user.id,
      purpose,
      maskAddress(user.email),
      sha256(token),
      iso(now),
      iso(now + FACE_LIMITS.linkMinutes * MINUTE),
    );
    return { to: user, accountId: a.id, purpose };
  });

  const staff = o.via === 'staff' || o.via === 'recheck';
  const meta = { verificationId: id, via: o.via, ...(o.staffId ? { staffId: o.staffId } : {}) };
  const origin = ctx.env.origins[0]!;
  try {
    await ctx.mailer.send(
      faceVerificationMail(to.email, to.first_name, `${origin}/face#${token}`, FACE_LIMITS.linkMinutes, origin, purpose === 'recheck'),
    );
  } catch (e) {
    // Nobody holds this link: end it, so the account is not left with a "sent" verification that never left.
    await ctx.db.run("UPDATE face_verifications SET status = 'superseded' WHERE id = ? AND status = 'sent'", id);
    // A re-verification that never left must not leave the account on hold with nobody holding a link: this request put the hold on, so it takes it off.
    if (o.via === 'recheck')
      await ctx.db.run(
        'UPDATE accounts SET face_hold_at = NULL, face_hold_by = NULL WHERE id = ? AND face_hold_at = ?',
        accountId,
        iso(now),
      );
    const category = e instanceof Error ? e.name : 'unknown';
    ctx.log.warn({ verificationId: id, category }, 'face verification e-mail failed'); // never the address, the link or the transport's message
    await ctx.audit.record(staff ? 'admin.kyc.face_link_failed' : 'kyc.face_link_failed', { ...o.actor, accountId }, { ...meta, category });
    throw new AppError('face_mail_failed', 'We could not send the e-mail. Please try again in a moment.', 502);
  }
  await ctx.audit.record(
    staff ? 'admin.kyc.face_link_sent' : 'kyc.face_link_sent',
    { ...o.actor, accountId },
    { ...meta, ...(purpose === 'recheck' ? { purpose } : {}) },
  );
  if (o.via === 'recheck')
    await ctx.audit.record('admin.kyc.face_recheck_requested', { ...o.actor, accountId }, { staffId: o.staffId, verificationId: id });
}

// ── the public capture page ─────────────────────────────────────────────────────────────────────────────────────────
export const linkInvalid = () => new AppError('face_link_invalid', 'This link is not valid or has expired.', 404);

/**
 * The row behind a token that can still be used: the link exists, was not replaced and has not expired. ONE failure for every reason (unknown, malformed,
 * replaced, expired): the page learns nothing it could probe with. A malformed value is hashed and looked up like any other, so the work done is the same.
 */
export async function linkFor(ctx: Ctx, token: unknown, now = Date.now(), opts: { allowRecorded?: boolean } = {}): Promise<FaceRow> {
  const given = typeof token === 'string' && token.length <= 200 ? token : '';
  const r = await ctx.db.one<FaceRow>(`SELECT ${COLUMNS} FROM face_verifications WHERE token_hash = ?`, sha256(given));
  const live =
    r && at(r.expires_at) > now && (r.status === 'sent' || r.status === 'opened' || (opts.allowRecorded && r.status === 'recorded'));
  if (!r || !live || !FACE_TOKEN_RE.test(given)) throw linkInvalid();
  return r;
}

export async function openLink(ctx: Ctx, token: unknown, actor: AuditActor, now = Date.now()): Promise<FaceSessionDto> {
  const r = await linkFor(ctx, token, now, { allowRecorded: true });
  if (r.status === 'sent') {
    const t = await ctx.db.run(
      "UPDATE face_verifications SET status = 'opened', opened_at = ? WHERE id = ? AND status = 'sent'",
      iso(now),
      r.id,
    );
    if (t.changes === 1)
      await ctx.audit.record('kyc.face_link_opened', { ...actor, accountId: r.account_id, userId: r.user_id }, { verificationId: r.id });
  }
  return {
    expiresAt: r.expires_at,
    steps: [...FACE_STEPS],
    stepTimeoutSeconds: FACE_LIMITS.stepTimeoutSeconds,
    purpose: r.purpose,
    maxVideoBytes: FACE_LIMITS.maxVideoBytes,
    maxDurationSeconds: FACE_LIMITS.maxDurationSeconds,
    mimeTypes: [...FACE_VIDEO_MIME],
    recorded: r.status === 'recorded',
  };
}

/**
 * The timings must fit the video and the check that produced them: the neutral pose came first and lasted long enough, each movement was asked after the
 * previous one was seen, was held long enough to be more than a flicker, did not take longer than the page waits, and nothing ends long after the video did.
 * (The measured gains are checked by `FaceMetaSchema` itself.) These are plausibility checks on figures the page reports: the video is still watched by a person.
 */
function checkTimings(meta: FaceMeta): void {
  const slack = 2_000;
  const limit = FACE_LIMITS.stepTimeoutSeconds * 1000 + slack;
  const bad = () => new AppError('validation_error', 'The recording does not match the movements that were asked.', 400);
  const tolerance = 250; // timer jitter between one instruction and the previous movement being seen
  let previousEnd: number = FACE_CHECK.neutralMs;
  for (const s of meta.steps) {
    const held = s.endMs - s.startMs;
    if (s.endMs > meta.durationMs + slack || s.startMs < previousEnd - tolerance || held < FACE_CHECK.holdMs || held > limit) throw bad();
    previousEnd = s.endMs;
  }
}

export interface UploadInput {
  token: unknown;
  meta: unknown;
  declaredMime: string | null;
  data: Buffer;
  userAgent: string | null;
  actor: AuditActor;
  now?: number;
}

/** Stores the recording: validated, encrypted, written once. */
export async function recordVideo(ctx: Ctx, i: UploadInput): Promise<void> {
  const now = i.now ?? Date.now();
  const r = await linkFor(ctx, i.token, now, { allowRecorded: true });
  if (r.status === 'recorded')
    throw new AppError('face_already_recorded', 'This recording was already sent. You can close this page.', 409);
  const parsed = FaceMetaSchema.safeParse(i.meta);
  if (!parsed.success) {
    const consent = parsed.error.issues.some((x) => x.path[0] === 'consent');
    // A recording of an older version of the page has no measured movements: it is refused like one whose movements were not completed.
    throw Errors.validation(
      consent
        ? 'Your consent is needed to send the recording.'
        : 'The recording does not show all the movements. Record it again and follow each instruction.',
    );
  }
  checkTimings(parsed.data);
  if (i.data.length < 1_024) throw new AppError('file_rejected', 'The recording is empty.', 400);
  if (i.data.length > FACE_LIMITS.maxVideoBytes) throw new AppError('file_rejected', 'The recording is too large.', 413);
  const real = sniffVideo(i.data);
  if (!real || real !== i.declaredMime) throw new AppError('file_rejected', 'The recording is not a valid video.', 415);

  const stored = await storeVideo(ctx, r.account_id, r.id, i.data);
  let changed = 0;
  let released = false;
  try {
    // One transaction: the recording and, for a re-verification (ADR-0036), the end of the hold on the account's money. A recording that is stored without
    // lifting the hold, or a lifted hold without a recording, cannot happen.
    await ctx.db.tx(async () => {
      changed = (
        await ctx.db.run(
          `UPDATE face_verifications SET status = 'recorded', recorded_at = ?, consent_at = ?, privacy_version = ?, video_mime = ?, video_size = ?,
                video_storage_key = ?, video_dek_enc = ?, meta_json = ?, user_agent = ?
          WHERE id = ? AND status IN ('sent','opened') AND expires_at > ?`,
          iso(now),
          iso(now), // the page sends the recording only after the person agreed to the notice: the consent is stamped when it arrives
          PRIVACY_VERSION,
          real,
          i.data.length,
          stored.storageKey,
          stored.sealed.dekEnc,
          JSON.stringify(parsed.data),
          i.userAgent ? i.userAgent.slice(0, 200) : null,
          r.id,
          iso(now),
        )
      ).changes;
      if (changed === 1 && r.purpose === 'recheck')
        released =
          (
            await ctx.db.run(
              'UPDATE accounts SET face_hold_at = NULL, face_hold_by = NULL WHERE id = ? AND face_hold_at IS NOT NULL',
              r.account_id,
            )
          ).changes === 1;
    });
  } catch (e) {
    await stored.remove();
    throw e;
  }
  if (changed !== 1) {
    // Lost a race (a second upload, a newer e-mail, the clock): the file is not kept.
    await stored.remove();
    const again = await ctx.db.one<{ status: string }>('SELECT status FROM face_verifications WHERE id = ?', r.id);
    if (again?.status === 'recorded')
      throw new AppError('face_already_recorded', 'This recording was already sent. You can close this page.', 409);
    throw linkInvalid();
  }
  await ctx.audit.record(
    'kyc.face_recorded',
    { ...i.actor, accountId: r.account_id, userId: r.user_id },
    { verificationId: r.id, sizeBytes: i.data.length, mime: real },
  );
  if (released)
    await ctx.audit.record(
      'kyc.face_recheck_completed',
      { ...i.actor, accountId: r.account_id, userId: r.user_id },
      { verificationId: r.id },
    );
}

// ── erasure (privacy) ───────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Destroys the recordings of an account (the same path as the identity documents: the wrapped key goes, so every copy in a backup is unreadable). The
 * rows stay as history (no DELETE grant) without the file, the timings, the browser or the masked address. Runs inside the caller's transaction and returns
 * the files to remove from the disk once it has committed.
 */
export async function eraseFaceVerifications(ctx: Ctx, accountId: string, now = new Date().toISOString()): Promise<string[]> {
  const rows = await ctx.db.all<{ id: string; video_storage_key: string | null }>(
    'SELECT id, video_storage_key FROM face_verifications WHERE account_id = ? AND erased_at IS NULL',
    accountId,
  );
  await ctx.db.run(
    `UPDATE face_verifications SET erased_at = ?, video_storage_key = NULL, video_dek_enc = NULL, user_agent = NULL, email_masked = 'erased',
            meta_json = CASE WHEN recorded_at IS NULL THEN NULL ELSE '{}' END,
            status = CASE WHEN status IN ('sent','opened') THEN 'superseded' ELSE status END
      WHERE account_id = ? AND erased_at IS NULL`,
    now,
    accountId,
  );
  return rows.map((r) => r.video_storage_key).filter((k): k is string => !!k);
}

export async function removeVideoFiles(ctx: Ctx, accountId: string, keys: string[]): Promise<void> {
  for (const k of keys) await rm(storagePath(ctx.env, accountId, k), { force: true });
}

// ── staff cancel a re-verification (ADR-0036) ─────────────────────────────────────────────
/**
 * Staff end a re-verification that is under way: the hold on the account's money is lifted and the live link stops working. Idempotent (an account with no
 * hold answers `false` and changes nothing). A recording already made is untouched (history). Returns whether a hold was lifted.
 */
export async function cancelFaceRecheck(ctx: Ctx, actor: AuditActor, staffId: string, accountId: string): Promise<boolean> {
  const lifted = await ctx.db.tx(async () => {
    const a = await ctx.db.one<{ id: string; face_hold_at: string | null }>(
      'SELECT id, face_hold_at FROM accounts WHERE id = ? FOR UPDATE',
      accountId,
    );
    if (!a) throw Errors.notFound('Merchant not found.');
    if (!a.face_hold_at) return false;
    await ctx.db.run("UPDATE face_verifications SET status = 'superseded' WHERE account_id = ? AND status IN ('sent','opened')", accountId);
    await ctx.db.run('UPDATE accounts SET face_hold_at = NULL, face_hold_by = NULL WHERE id = ?', accountId);
    await ctx.audit.record('admin.kyc.face_recheck_canceled', { ...actor, accountId }, { staffId });
    return true;
  });
  return lifted;
}
