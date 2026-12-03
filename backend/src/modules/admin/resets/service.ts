import {
  RESET_MAX_CODE_ATTEMPTS,
  RESET_MAX_SENDS,
  RESET_RESEND_COOLDOWN_SECONDS,
  RESET_TTL_HOURS,
  isSubset,
  type ResetCompleteRequest,
  type ResetStartResponse,
  type StaffResetSentDto,
  type StaffResetStart,
  type AdminStaffMemberDto,
} from '@cashew/shared';
import type { Ctx } from '../../../lib/context.js';
import { decryptField, encryptField, randomToken, safeEqual, sha256 } from '../../../lib/crypto.js';
import { AppError, Errors } from '../../../lib/errors.js';
import { newId } from '../../../lib/ids.js';
import { hashPassword, passwordProblem } from '../../../lib/password.js';
import { staffResetDoneMail, staffResetMail } from '../../../lib/staff-reset-mails.js';
import { checkTotp, generateTotpSecret, staffTotpUri, totpQr } from '../../../lib/totp.js';
import { liveStaffPermissions, staffPermissions } from '../access.js';
import { clearLockouts } from '../provision.js';
import { STAFF_ID } from '../query.js';
import { claimStaffStep, clearStaffCodeFailures, requireStaffCode, wrongStaffCode } from '../second-factor.js';
import type { StaffAuth, StaffRow, StaffSessionService } from '../session.js';
import { ADMIN_LOCK, loadStaffMember } from '../staff.js';

/**
 * Resetting the sign-in of a staff member who lost their password or their authenticator (ADR-0041). A member with `staff:manage` starts it; the member
 * finishes it from a single-use link in their own mailbox. Nothing secret ever passes through the person who starts it.
 *
 *  - Starting it locks the member's CURRENT credentials at once (`staff_users.reset_pending_at`, every session and sign-in attempt ended): a lost phone must
 *    stop working the moment the reset is asked for. Cancelling it gives them back; completing it replaces them.
 *  - The link carries a 256-bit token in its URL FRAGMENT; only its SHA-256 is stored. It is never returned to the person who started the reset, logged,
 *    audited or put in a query string. Every refusal at the link says the same for an unknown, used, replaced and expired link.
 *  - The new authenticator secret is generated on the server, kept encrypted until the reset ends, and shown only to the holder of the link. The reset is
 *    completed only with a valid code from THAT authenticator, so a link alone is never enough to take the account over.
 *  - Completing it is ONE transaction under the reset's row lock: of any number of parallel completions, or a completion racing a cancellation, exactly
 *    one outcome happens.
 */
const TTL_MS = RESET_TTL_HOURS * 3_600_000;
const aadOf = (resetId: string) => `staff-reset:${resetId}:mfa`;
const nowIso = () => new Date().toISOString();
type Actor = { ip: string | null; userAgent: string | null };

interface ResetRow {
  id: string;
  staff_id: string;
  token_hash: string;
  expires_at: string;
  created_by: string;
  created_at: string;
  last_sent_at: string;
  send_count: number;
  attempts: number;
  enrolment_secret_enc: string | null;
  completed_at: string | null;
  revoked_at: string | null;
}
const COLUMNS = `r.id, r.staff_id, r.token_hash, r.expires_at, r.created_by, r.created_at, r.last_sent_at, r.send_count, r.attempts,
  r.enrolment_secret_enc, r.completed_at, r.revoked_at`;

/** Whether a link can still be used: open, in time, and with code attempts left. An expiry that cannot be read counts as expired (fail closed). */
const usable = (r: Pick<ResetRow, 'completed_at' | 'revoked_at' | 'expires_at' | 'attempts'>, now = Date.now()): boolean =>
  !r.completed_at && !r.revoked_at && Date.parse(r.expires_at) > now && Number(r.attempts) < RESET_MAX_CODE_ATTEMPTS;

const invalidLink = () => new AppError('token_invalid', 'This reset link is not valid or has expired.', 400);
const outranked = () => new AppError('forbidden', 'This member has access you do not have yourself, so you cannot manage them.', 403);
const link = (ctx: Ctx, token: string) => `${ctx.env.origins[0]}/admin/reset#token=${token}`;

/** Sends the reset mail. False = it could not be sent (the caller says so; the reset stays open and can be sent again). */
async function sendReset(ctx: Ctx, target: Pick<StaffRow, 'email' | 'name'>, token: string, requestedByName: string, expiresAt: string) {
  try {
    await ctx.mailer.send(
      staffResetMail(target.email, target.name, ctx.env.origins[0]!, { link: link(ctx, token), requestedByName, expiresAt }),
    );
    return true;
  } catch (e) {
    ctx.log.warn({ err: (e as Error)?.name }, 'staff reset e-mail could not be sent');
    return false;
  }
}

/** The member a manager acts on: it must exist, hold nothing the manager does not, and be somebody else. Read without a lock: the writes re-check under it. */
async function manageable(ctx: Ctx, a: StaffAuth, rawId: string): Promise<StaffRow> {
  if (!STAFF_ID.test(rawId)) throw Errors.notFound('Staff member not found.');
  const target = await ctx.db.one<StaffRow>('SELECT * FROM staff_users WHERE id = ?', rawId);
  if (!target) throw Errors.notFound('Staff member not found.');
  if (target.id === a.staff.id)
    throw new AppError(
      'conflict',
      'You cannot reset your own sign-in. Ask another administrator, or change your password from your account.',
      409,
    );
  if (!isSubset(staffPermissions(target), staffPermissions(a.staff))) throw outranked();
  return target;
}

/** Inside a transaction, with the administrators' lock held: the manager's access as it is NOW (a reset started while it was being removed cannot finish). */
async function assertManagerNow(ctx: Ctx, a: StaffAuth, target: Pick<StaffRow, 'role' | 'permissions'>): Promise<void> {
  const mineNow = await liveStaffPermissions(ctx.db, a.staff.id);
  if (!mineNow.includes('staff:manage')) throw new AppError('forbidden', 'Your access does not include this.', 403);
  if (!isSubset(staffPermissions(target), mineNow)) throw outranked();
}

/** Every writer takes the member's row first and the reset's row second: two requests on the same member never wait for each other in a circle. */
const lockMember = (ctx: Ctx, staffId: string) => ctx.db.one<StaffRow>('SELECT * FROM staff_users WHERE id = ? FOR UPDATE', staffId);

// ── for staff with `staff:manage` ───────────────────────────────────────────
/**
 * Starts a reset and e-mails the link. Order: the request is valid and the member is one this person may manage (no code is spent on a refused request) →
 * the manager's authenticator code is CHECKED (and the lockout counted) → ONE transaction spends the code, locks the member's current credentials, ends
 * their sessions, replaces any earlier open reset and writes the audit entry.
 */
export async function startReset(
  ctx: Ctx,
  sessions: StaffSessionService,
  a: StaffAuth,
  actor: Actor,
  rawId: string,
  body: StaffResetStart,
): Promise<StaffResetSentDto> {
  const { db } = ctx;
  const found = await manageable(ctx, a, rawId);
  if (found.disabled_at) throw new AppError('conflict', 'This member is disabled. Enable them first.', 409);
  const step = await requireStaffCode(ctx, a.staff, body.totpCode, () =>
    ctx.audit.record('admin.staff.code_failed', actor, { staffId: a.staff.id, action: 'reset' }),
  );
  const token = randomToken(32);
  const id = newId('rst');
  const now = nowIso();
  const expiresAt = new Date(Date.now() + TTL_MS).toISOString();
  await db.tx(async () => {
    await db.run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ADMIN_LOCK);
    if (!(await claimStaffStep(ctx, a.staff.id, step))) throw wrongStaffCode(); // spent by a parallel request: only one wins
    const row = await lockMember(ctx, found.id);
    if (!row) throw Errors.notFound('Staff member not found.');
    if (row.disabled_at) throw new AppError('conflict', 'This member is disabled. Enable them first.', 409);
    await assertManagerNow(ctx, a, row);
    if (row.role === 'admin') {
      // The console always keeps a full-access member who can sign in. (The manager of an administrator is one, so this holds; it is checked, not assumed.)
      const others = (await db.one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM staff_users WHERE role = 'admin' AND disabled_at IS NULL AND reset_pending_at IS NULL AND id != ?",
        row.id,
      ))!.n;
      if (Number(others) === 0) throw new AppError('conflict', 'This is the last active admin: the console must always keep one.', 409);
    }
    // An earlier open reset (its link not used) is replaced: its link stops working.
    await db.run(
      'UPDATE staff_resets SET revoked_at = ?, enrolment_secret_enc = NULL WHERE staff_id = ? AND completed_at IS NULL AND revoked_at IS NULL',
      now,
      row.id,
    );
    await db.run(
      `INSERT INTO staff_resets (id, staff_id, token_hash, expires_at, created_by, created_at, last_sent_at, send_count, attempts)
       VALUES (?,?,?,?,?,?,?,1,0)`,
      id,
      row.id,
      sha256(token),
      expiresAt,
      a.staff.id,
      now,
      now,
    );
    await db.run('UPDATE staff_users SET reset_pending_at = ? WHERE id = ?', now, row.id);
    await sessions.revokeAllForStaff(row.id);
    await db.run('DELETE FROM staff_login_challenges WHERE staff_id = ?', row.id);
    await ctx.audit.record('admin.staff.reset_requested', actor, { staffId: a.staff.id, targetStaffId: row.id, resetId: id });
  });
  await clearStaffCodeFailures(ctx, a.staff);
  const emailSent = await sendReset(ctx, found, token, a.staff.name, expiresAt);
  return { member: await loadStaffMember(ctx, found.id), emailSent };
}

/** A new link (the old one stops working at once) and a new authenticator enrolment. Throttled, and capped per reset. */
export async function resendReset(ctx: Ctx, a: StaffAuth, actor: Actor, rawId: string): Promise<StaffResetSentDto> {
  const { db } = ctx;
  const found = await manageable(ctx, a, rawId);
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + TTL_MS).toISOString();
  await db.tx(async () => {
    const member = await lockMember(ctx, found.id);
    if (!member) throw Errors.notFound('Staff member not found.');
    await assertManagerNow(ctx, a, member);
    const r = await db.one<ResetRow>(
      `SELECT ${COLUMNS} FROM staff_resets r WHERE r.staff_id = ? AND r.completed_at IS NULL AND r.revoked_at IS NULL FOR UPDATE`,
      found.id,
    );
    if (!r) throw new AppError('conflict', 'There is no reset in progress for this member.', 409);
    const wait = Date.parse(r.last_sent_at) + RESET_RESEND_COOLDOWN_SECONDS * 1000 - Date.now();
    if (wait > 0)
      throw new AppError('rate_limited', 'This link was sent a moment ago. Wait a minute before sending it again.', 429, undefined, {
        'retry-after': String(Math.ceil(wait / 1000)),
      });
    if (Number(r.send_count) >= RESET_MAX_SENDS)
      throw new AppError('conflict', 'This reset was already sent several times. Cancel it and start a new one.', 409);
    // The enrolment is cleared too: whoever saw the old link must not hold the authenticator secret of the new one. The code attempts start again.
    await db.run(
      'UPDATE staff_resets SET token_hash = ?, expires_at = ?, last_sent_at = ?, send_count = send_count + 1, attempts = 0, enrolment_secret_enc = NULL WHERE id = ?',
      sha256(token),
      expiresAt,
      nowIso(),
      r.id,
    );
    await ctx.audit.record('admin.staff.reset_resent', actor, { staffId: a.staff.id, targetStaffId: found.id, resetId: r.id });
  });
  const emailSent = await sendReset(ctx, found, token, a.staff.name, expiresAt);
  return { member: await loadStaffMember(ctx, found.id), emailSent };
}

/** Cancels the open reset (idempotent) and gives the member their own password and authenticator back. */
export async function cancelReset(ctx: Ctx, a: StaffAuth, actor: Actor, rawId: string): Promise<AdminStaffMemberDto> {
  const { db } = ctx;
  const found = await manageable(ctx, a, rawId);
  await db.tx(async () => {
    const member = await lockMember(ctx, found.id);
    if (!member) throw Errors.notFound('Staff member not found.');
    await assertManagerNow(ctx, a, member);
    const r = await db.one<ResetRow>(
      `SELECT ${COLUMNS} FROM staff_resets r WHERE r.staff_id = ? AND r.completed_at IS NULL AND r.revoked_at IS NULL FOR UPDATE`,
      found.id,
    );
    if (!r) return; // nothing open: nothing to do, nothing to audit
    await db.run('UPDATE staff_resets SET revoked_at = ?, enrolment_secret_enc = NULL WHERE id = ?', nowIso(), r.id);
    await db.run('UPDATE staff_users SET reset_pending_at = NULL WHERE id = ?', found.id);
    await ctx.audit.record('admin.staff.reset_cancelled', actor, { staffId: a.staff.id, targetStaffId: found.id, resetId: r.id });
  });
  return loadStaffMember(ctx, found.id);
}

// ── for the member (no session) ─────────────────────────────────────────────
interface LinkRow extends ResetRow {
  email: string;
  name: string;
  disabled_at: string | null;
}
async function byToken(ctx: Ctx, token: string): Promise<LinkRow | null> {
  const hash = sha256(token);
  const row = await ctx.db.one<LinkRow>(
    `SELECT ${COLUMNS}, u.email, u.name, u.disabled_at FROM staff_resets r JOIN staff_users u ON u.id = r.staff_id WHERE r.token_hash = ?`,
    hash,
  );
  return row && safeEqual(row.token_hash, hash) ? row : null;
}

/**
 * The first screen of the link: who is signing in again, and the NEW authenticator to enrol (a secret generated here, kept encrypted, the same on every
 * call until the reset ends). Nothing is changed except that secret.
 */
export async function startResetLink(ctx: Ctx, token: string): Promise<ResetStartResponse> {
  const row = await byToken(ctx, token);
  if (!row || !usable(row) || row.disabled_at) throw invalidLink();
  let secret: string;
  if (row.enrolment_secret_enc) secret = decryptField(ctx.env.encryptionKey, row.enrolment_secret_enc, aadOf(row.id));
  else {
    const fresh = generateTotpSecret();
    // Compare-and-swap: of two first opens at once, one secret wins and both read that one.
    await ctx.db.run(
      'UPDATE staff_resets SET enrolment_secret_enc = ? WHERE id = ? AND enrolment_secret_enc IS NULL AND completed_at IS NULL AND revoked_at IS NULL',
      encryptField(ctx.env.encryptionKey, fresh, aadOf(row.id)),
      row.id,
    );
    const again = await ctx.db.one<{ enrolment_secret_enc: string | null }>(
      'SELECT enrolment_secret_enc FROM staff_resets WHERE id = ?',
      row.id,
    );
    if (!again?.enrolment_secret_enc) throw invalidLink();
    secret = decryptField(ctx.env.encryptionKey, again.enrolment_secret_enc, aadOf(row.id));
  }
  const uri = staffTotpUri(row.email, secret);
  return { email: row.email, name: row.name, expiresAt: row.expires_at, enrolment: { secret, otpauthUri: uri, qr: await totpQr(uri) } };
}

/**
 * Replaces the member's password and authenticator. Order: the link is valid → the password is acceptable (no attempt used up) → ONE attempt of the code
 * budget is claimed BEFORE the code is looked at (parallel guesses together never exceed the budget) → the code is checked against the enrolled secret →
 * ONE transaction, under the reset's row lock, swaps the credentials, ends every session and closes the reset. The member is NOT signed in.
 */
export async function completeReset(ctx: Ctx, actor: Actor, body: ResetCompleteRequest): Promise<{ email: string }> {
  const { db } = ctx;
  const row = await byToken(ctx, body.token);
  if (!row || !usable(row) || row.disabled_at || !row.enrolment_secret_enc) throw invalidLink();
  const problem = passwordProblem(body.password, { email: row.email, firstName: row.name.split(' ')[0] ?? '', lastName: '' });
  if (problem) throw new AppError('weak_password', problem, 400, { password: problem });

  const claimed = await db.one<{ attempts: number }>(
    'UPDATE staff_resets SET attempts = attempts + 1 WHERE id = ? AND attempts < ? AND completed_at IS NULL AND revoked_at IS NULL AND expires_at > ? RETURNING attempts',
    row.id,
    RESET_MAX_CODE_ATTEMPTS,
    nowIso(),
  );
  if (!claimed) throw invalidLink();
  const secret = decryptField(ctx.env.encryptionKey, row.enrolment_secret_enc, aadOf(row.id));
  const step = checkTotp(secret, body.code, null);
  if (step === null) {
    // The member stays locked when the budget is used up (someone is guessing): the link is dead until a manager sends a new one.
    throw new AppError('mfa_invalid', 'That code is not valid. Check the app and try again.', 400, { code: 'That code is not valid' });
  }

  const hash = await hashPassword(ctx.env.peppers, body.password); // slow and CPU-bound: done before the transaction, never inside the lock
  const at = nowIso();
  await db.tx(async () => {
    const member = await lockMember(ctx, row.staff_id);
    const r = await db.one<ResetRow>(`SELECT ${COLUMNS} FROM staff_resets r WHERE r.id = ? FOR UPDATE`, row.id);
    if (!r || r.completed_at || r.revoked_at || !(Date.parse(r.expires_at) > Date.now())) throw invalidLink(); // cancelled, replaced or expired while we were busy
    if (!member || member.disabled_at) throw invalidLink();
    await db.run(
      `UPDATE staff_users SET password_hash = ?, password_changed_at = ?, must_change_password = 0, mfa_secret_enc = ?, mfa_last_step = ?, reset_pending_at = NULL
       WHERE id = ?`,
      hash,
      at,
      encryptField(ctx.env.encryptionKey, secret, `staff:${member.id}:mfa`),
      step, // the code just used counts as spent: it cannot be replayed to sign in
      member.id,
    );
    await db.run('UPDATE staff_resets SET completed_at = ?, enrolment_secret_enc = NULL WHERE id = ?', at, r.id);
    await db.run('UPDATE staff_sessions SET revoked_at = ? WHERE staff_id = ? AND revoked_at IS NULL', at, member.id);
    await db.run('DELETE FROM staff_login_challenges WHERE staff_id = ?', member.id);
    await clearLockouts(ctx, member.email); // the lockouts of the old credentials do not follow the new ones
    await ctx.audit.record('admin.staff.reset_completed', actor, { staffId: member.id, resetId: r.id });
  });
  notifyDone(ctx, { memberId: row.staff_id, memberName: row.name, memberEmail: row.email, startedBy: row.created_by, at });
  return { email: row.email };
}

/** Tells the member and whoever started the reset. Fire and forget: a mail problem never undoes the reset. No link, nothing secret. */
function notifyDone(ctx: Ctx, d: { memberId: string; memberName: string; memberEmail: string; startedBy: string; at: string }): void {
  void (async () => {
    try {
      const starter = await ctx.db.one<{ email: string; name: string; disabled_at: string | null }>(
        'SELECT email, name, disabled_at FROM staff_users WHERE id = ?',
        d.startedBy,
      );
      const origin = ctx.env.origins[0]!;
      void ctx.mailer.send(staffResetDoneMail(d.memberEmail, d.memberName, origin, { ...d, ownSignIn: true })).catch(() => undefined);
      if (starter && !starter.disabled_at && d.startedBy !== d.memberId)
        void ctx.mailer.send(staffResetDoneMail(starter.email, starter.name, origin, { ...d, ownSignIn: false })).catch(() => undefined);
    } catch {
      /* never blocks the reset */
    }
  })();
}
