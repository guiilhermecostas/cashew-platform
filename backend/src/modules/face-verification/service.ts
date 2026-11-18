import { rm } from 'node:fs/promises';
import {
  FACE_COUNTRY,
  FACE_LIMITS,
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
  /** `submit`: the application was just submitted (a fresh start); `merchant` / `staff`: a new e-mail for the current application. */
  via: 'submit' | 'merchant' | 'staff';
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
  const { to, accountId } = await ctx.db.tx(async () => {
    const a = await ctx.db.one<AccountRow>('SELECT * FROM accounts WHERE id = ? FOR UPDATE', o.accountId);
    if (!a) throw Errors.notFound();
    if (a.kyc_country !== FACE_COUNTRY)
      throw new AppError('face_unavailable', 'The face verification does not apply to this account.', 409);
    if (a.kyc_status !== 'pending_review') throw new AppError('kyc_invalid_state', 'The verification is not waiting for review.', 409);
    const current = (await rowsOfApplication(ctx, a))[0] ?? null;
    if (o.via !== 'submit' && current?.status === 'recorded')
      throw new AppError('face_already_recorded', 'The face verification was already recorded.', 409);

    // The person: given, else the one who got the last e-mail, else the owner of the account.
    const userId = o.userId ?? current?.user_id;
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
    // A new submission starts fresh: the first e-mail of an application never waits for the cooldown of the previous one.
    if (o.via !== 'submit' && last) {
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

    // The older link stops working (and, on a new submission, the older recording is history: only the latest verification counts).
    await ctx.db.run(
      `UPDATE face_verifications SET status = 'superseded' WHERE account_id = ? AND status IN (${o.via === 'submit' ? "'sent','opened','recorded'" : "'sent','opened'"})`,
      a.id,
    );
    await ctx.db.run(
      `INSERT INTO face_verifications (id, account_id, user_id, email_masked, token_hash, status, created_at, expires_at) VALUES (?,?,?,?,?,'sent',?,?)`,
      id,
      a.id,
      user.id,
      maskAddress(user.email),
      sha256(token),
      iso(now),
      iso(now + FACE_LIMITS.linkMinutes * MINUTE),
    );
    return { to: user, accountId: a.id };
  });

  const staff = o.via === 'staff';
  const meta = { verificationId: id, via: o.via, ...(o.staffId ? { staffId: o.staffId } : {}) };
  const origin = ctx.env.origins[0]!;
  try {
    await ctx.mailer.send(faceVerificationMail(to.email, to.first_name, `${origin}/face#${token}`, FACE_LIMITS.linkMinutes, origin));
  } catch (e) {
    // Nobody holds this link: end it, so the account is not left with a "sent" verification that never left.
    await ctx.db.run("UPDATE face_verifications SET status = 'superseded' WHERE id = ? AND status = 'sent'", id);
    const category = e instanceof Error ? e.name : 'unknown';
    ctx.log.warn({ verificationId: id, category }, 'face verification e-mail failed'); // never the address, the link or the transport's message
    await ctx.audit.record(staff ? 'admin.kyc.face_link_failed' : 'kyc.face_link_failed', { ...o.actor, accountId }, { ...meta, category });
    throw new AppError('face_mail_failed', 'We could not send the e-mail. Please try again in a moment.', 502);
  }
  await ctx.audit.record(staff ? 'admin.kyc.face_link_sent' : 'kyc.face_link_sent', { ...o.actor, accountId }, meta);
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
    stepSeconds: FACE_LIMITS.stepSeconds,
    maxVideoBytes: FACE_LIMITS.maxVideoBytes,
    maxDurationSeconds: FACE_LIMITS.maxDurationSeconds,
    mimeTypes: [...FACE_VIDEO_MIME],
    recorded: r.status === 'recorded',
  };
}

/** The timings must fit the video: steps in the asked order, each after the previous one began, none ending long after the video did. */
function checkTimings(meta: FaceMeta): void {
  const slack = 2_000;
  let previousStart = -1;
  for (const s of meta.steps) {
    if (s.endMs > meta.durationMs + slack || s.startMs < previousStart)
      throw new AppError('validation_error', 'The recording does not match the steps that were asked.', 400);
    previousStart = s.startMs;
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
  if (!parsed.success)
    throw Errors.validation(
      parsed.error.issues.some((x) => x.path[0] === 'consent')
        ? 'Your consent is needed to send the recording.'
        : 'The recording details are not valid.',
    );
  checkTimings(parsed.data);
  if (i.data.length < 1_024) throw new AppError('file_rejected', 'The recording is empty.', 400);
  if (i.data.length > FACE_LIMITS.maxVideoBytes) throw new AppError('file_rejected', 'The recording is too large.', 413);
  const real = sniffVideo(i.data);
  if (!real || real !== i.declaredMime) throw new AppError('file_rejected', 'The recording is not a valid video.', 415);

  const stored = await storeVideo(ctx, r.account_id, r.id, i.data);
  let changed = 0;
  try {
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
