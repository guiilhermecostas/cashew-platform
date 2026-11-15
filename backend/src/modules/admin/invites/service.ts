import {
  INVITE_MAX_CODE_ATTEMPTS,
  INVITE_MAX_SENDS,
  INVITE_RESEND_COOLDOWN_SECONDS,
  INVITE_TTL_HOURS,
  MAX_PENDING_INVITES,
  isSubset,
  permissionsFor,
  roleFor,
  type InviteAcceptRequest,
  type InviteStartResponse,
  type StaffInviteCreate,
  type StaffInviteDto,
  type StaffInviteSentDto,
  type StaffInviteStatus,
  type StaffPermission,
  type StaffRole,
} from '@cashew/shared';
import { isUniqueViolation } from '../../../db/client.js';
import type { Ctx } from '../../../lib/context.js';
import { decryptField, encryptField, randomToken, safeEqual, sha256 } from '../../../lib/crypto.js';
import { AppError, Errors } from '../../../lib/errors.js';
import { newId } from '../../../lib/ids.js';
import { hashPassword, passwordProblem } from '../../../lib/password.js';
import { staffInviteMail, staffJoinedMail } from '../../../lib/staff-invite-mails.js';
import { checkTotp, generateTotpSecret, staffTotpUri, totpQr } from '../../../lib/totp.js';
import { liveStaffPermissions, staffPermissions } from '../access.js';
import { INVITE_ID } from '../query.js';
import { claimStaffStep, clearStaffCodeFailures, requireStaffCode, wrongStaffCode } from '../second-factor.js';
import { ADMIN_LOCK, checkGrant } from '../staff.js';
import type { StaffAuth } from '../session.js';

/**
 * Staff invitations (ADR-0023). An administrator names an address and the access it gets; the invitee receives a single-use link, chooses a password
 * and enrols an authenticator, and becomes a staff member with exactly that access. Nothing here signs anyone in.
 *
 *  - The link carries a 256-bit token in its URL FRAGMENT; only its SHA-256 is stored. The token is never returned to the person who created the
 *    invitation, logged, audited or put in a query string.
 *  - Everything a refusal says is the same for an unknown, used, revoked and expired link: nobody learns which.
 *  - Accepting spends ONE transaction under the invitation's row lock: of any number of parallel accepts, or an accept racing a revoke, exactly one
 *    outcome happens, and a revoked or expired invitation can never create a member.
 */
const TTL_MS = INVITE_TTL_HOURS * 3_600_000;
const aadOf = (inviteId: string) => `staff-invite:${inviteId}:mfa`;
const nowIso = () => new Date().toISOString();

export interface InviteRow {
  id: string;
  email: string;
  permissions: string;
  role: StaffRole;
  token_hash: string;
  expires_at: string;
  created_by: string;
  created_at: string;
  last_sent_at: string;
  send_count: number;
  attempts: number;
  enrolment_secret_enc: string | null;
  accepted_at: string | null;
  accepted_staff_id: string | null;
  revoked_at: string | null;
}
type ListRow = InviteRow & { invited_by: string };

/** The permissions an invitation carries (closed; an unreadable list grants nothing; `admin` = every permission). */
export const invitePermissions = (row: Pick<InviteRow, 'role' | 'permissions'>): StaffPermission[] => {
  let stored: unknown = [];
  try {
    stored = JSON.parse(row.permissions);
  } catch {
    stored = [];
  }
  return permissionsFor(row.role, Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : []);
};

/** pending | accepted | expired | revoked. An expiry that cannot be read counts as expired (fail closed). */
export function inviteStatus(row: Pick<InviteRow, 'accepted_at' | 'revoked_at' | 'expires_at'>, now = Date.now()): StaffInviteStatus {
  if (row.accepted_at) return 'accepted';
  if (row.revoked_at) return 'revoked';
  return Date.parse(row.expires_at) > now ? 'pending' : 'expired';
}

const toDto = (r: ListRow): StaffInviteDto => ({
  id: r.id,
  email: r.email,
  permissions: invitePermissions(r),
  role: r.role,
  status: inviteStatus(r),
  invitedBy: r.invited_by,
  createdAt: r.created_at,
  lastSentAt: r.last_sent_at,
  sendCount: Number(r.send_count),
  expiresAt: r.expires_at,
  acceptedAt: r.accepted_at,
});

const invalidLink = () => new AppError('token_invalid', 'This invitation link is not valid or has expired.', 400);
const outranked = () => new AppError('forbidden', 'This invitation gives access you do not have yourself, so you cannot manage it.', 403);
const link = (ctx: Ctx, token: string) => `${ctx.env.origins[0]}/admin/invite#token=${token}`;

const COLUMNS = `i.id, i.email, i.permissions, i.role, i.token_hash, i.expires_at, i.created_by, i.created_at, i.last_sent_at, i.send_count, i.attempts,
  i.enrolment_secret_enc, i.accepted_at, i.accepted_staff_id, i.revoked_at`;

async function loadDto(ctx: Ctx, id: string): Promise<StaffInviteDto> {
  const row = await ctx.db.one<ListRow>(
    `SELECT ${COLUMNS}, s.name AS invited_by FROM staff_invites i JOIN staff_users s ON s.id = i.created_by WHERE i.id = ?`,
    id,
  );
  if (!row) throw Errors.notFound('Invitation not found.');
  return toDto(row);
}

/** Sends the invitation mail. False = it could not be sent (the caller says so; the invitation still exists and can be re-sent). */
async function sendInvite(
  ctx: Ctx,
  to: string,
  token: string,
  inviterName: string,
  permissions: readonly StaffPermission[],
  expiresAt: string,
) {
  try {
    await ctx.mailer.send(staffInviteMail(to, ctx.env.origins[0]!, { link: link(ctx, token), inviterName, permissions, expiresAt }));
    return true;
  } catch (e) {
    ctx.log.warn({ err: (e as Error)?.name }, 'staff invitation e-mail could not be sent');
    return false;
  }
}

// ── for staff with `staff:manage` ───────────────────────────────────────────
export async function listInvites(ctx: Ctx): Promise<StaffInviteDto[]> {
  return (
    await ctx.db.all<ListRow>(
      `SELECT ${COLUMNS}, s.name AS invited_by FROM staff_invites i JOIN staff_users s ON s.id = i.created_by ORDER BY i.created_at DESC, i.id DESC LIMIT 200`,
    )
  ).map(toDto);
}

/**
 * Creates an invitation and e-mails it. Order: the request is valid and within what the inviter holds (no code is spent on a refused request) → the
 * inviter's authenticator code is CHECKED (and the lockout counted) → ONE transaction spends the code and writes the invitation and the audit entry.
 */
export async function createInvite(
  ctx: Ctx,
  a: StaffAuth,
  actor: { ip: string | null; userAgent: string | null },
  body: StaffInviteCreate,
): Promise<StaffInviteSentDto> {
  const { db } = ctx;
  const perms = checkGrant(body.permissions, staffPermissions(a.staff), body.confirmFullAccess);
  const email = body.email;
  if (await db.one('SELECT 1 FROM staff_users WHERE lower(email) = lower(?)', email))
    throw new AppError('conflict', 'This address already belongs to a staff member.', 409);
  const pending = await db.one<{ n: number }>(
    'SELECT COUNT(*) AS n FROM staff_invites WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?',
    nowIso(),
  );
  if (Number(pending!.n) >= MAX_PENDING_INVITES)
    throw new AppError('conflict', `There are already ${MAX_PENDING_INVITES} pending invitations. Revoke some first.`, 409);

  const step = await requireStaffCode(ctx, a.staff, body.totpCode, () =>
    ctx.audit.record('admin.staff.code_failed', actor, { staffId: a.staff.id, action: 'invite' }),
  );
  const token = randomToken(32);
  const id = newId('inv');
  const now = nowIso();
  const expiresAt = new Date(Date.now() + TTL_MS).toISOString();
  const role = roleFor(perms);
  try {
    await db.tx(async () => {
      if (!(await claimStaffStep(ctx, a.staff.id, step))) throw wrongStaffCode(); // spent by a parallel request: only one wins
      const mineNow = await liveStaffPermissions(db, a.staff.id); // access removed while this request was in flight: it cannot finish
      if (!mineNow.includes('staff:manage') || !isSubset(perms, mineNow))
        throw new AppError('forbidden', 'Your access does not include this.', 403);
      // An invitation that ran out of time no longer blocks a new one for the same address.
      await db.run(
        'UPDATE staff_invites SET revoked_at = ?, enrolment_secret_enc = NULL WHERE lower(email) = lower(?) AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= ?',
        now,
        email,
        now,
      );
      await db.run(
        `INSERT INTO staff_invites (id, email, permissions, role, token_hash, expires_at, created_by, created_at, last_sent_at, send_count, attempts)
         VALUES (?,?,?,?,?,?,?,?,?,1,0)`,
        id,
        email,
        JSON.stringify(perms),
        role,
        sha256(token),
        expiresAt,
        a.staff.id,
        now,
        now,
      );
      await ctx.audit.record('admin.staff.invited', actor, { staffId: a.staff.id, inviteId: id, role, permissions: perms });
    });
  } catch (e) {
    if (isUniqueViolation(e))
      throw new AppError('conflict', 'There is already a pending invitation for this address. Re-send or revoke it.', 409);
    throw e;
  }
  await clearStaffCodeFailures(ctx, a.staff);
  const emailSent = await sendInvite(ctx, email, token, a.staff.name, perms, expiresAt);
  return { ...(await loadDto(ctx, id)), emailSent };
}

/** A new link (the old one stops working at once) and a new authenticator enrolment. Throttled, and capped per invitation. */
export async function resendInvite(
  ctx: Ctx,
  a: StaffAuth,
  actor: { ip: string | null; userAgent: string | null },
  rawId: string,
): Promise<StaffInviteSentDto> {
  if (!INVITE_ID.test(rawId)) throw Errors.notFound('Invitation not found.');
  const { db } = ctx;
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + TTL_MS).toISOString();
  const row = await db.tx(async () => {
    const mine = await liveStaffPermissions(db, a.staff.id);
    if (!mine.includes('staff:manage')) throw new AppError('forbidden', 'Your access does not include this.', 403);
    const r = await db.one<InviteRow>(`SELECT ${COLUMNS} FROM staff_invites i WHERE i.id = ? FOR UPDATE`, rawId);
    if (!r) throw Errors.notFound('Invitation not found.');
    if (r.accepted_at) throw new AppError('conflict', 'This invitation was already accepted.', 409);
    if (r.revoked_at) throw new AppError('conflict', 'This invitation was revoked. Create a new one.', 409);
    if (!isSubset(invitePermissions(r), mine)) throw outranked();
    const wait = Date.parse(r.last_sent_at) + INVITE_RESEND_COOLDOWN_SECONDS * 1000 - Date.now();
    if (wait > 0)
      throw new AppError('rate_limited', 'This invitation was sent a moment ago. Wait a minute before sending it again.', 429, undefined, {
        'retry-after': String(Math.ceil(wait / 1000)),
      });
    if (Number(r.send_count) >= INVITE_MAX_SENDS)
      throw new AppError('conflict', 'This invitation was already sent several times. Revoke it and create a new one.', 409);
    const now = nowIso();
    // The enrolment is cleared too: whoever saw the old link must not hold the authenticator secret of the new one.
    await db.run(
      'UPDATE staff_invites SET token_hash = ?, expires_at = ?, last_sent_at = ?, send_count = send_count + 1, attempts = 0, enrolment_secret_enc = NULL WHERE id = ?',
      sha256(token),
      expiresAt,
      now,
      r.id,
    );
    await ctx.audit.record('admin.staff.invite_resent', actor, { staffId: a.staff.id, inviteId: r.id });
    return r;
  });
  const emailSent = await sendInvite(ctx, row.email, token, a.staff.name, invitePermissions(row), expiresAt);
  return { ...(await loadDto(ctx, row.id)), emailSent };
}

/** Cancels an open invitation (idempotent). An accepted one cannot be revoked: disable the member instead. */
export async function revokeInvite(
  ctx: Ctx,
  a: StaffAuth,
  actor: { ip: string | null; userAgent: string | null },
  rawId: string,
): Promise<StaffInviteDto> {
  if (!INVITE_ID.test(rawId)) throw Errors.notFound('Invitation not found.');
  const { db } = ctx;
  await db.tx(async () => {
    const mine = await liveStaffPermissions(db, a.staff.id);
    if (!mine.includes('staff:manage')) throw new AppError('forbidden', 'Your access does not include this.', 403);
    const r = await db.one<InviteRow>(`SELECT ${COLUMNS} FROM staff_invites i WHERE i.id = ? FOR UPDATE`, rawId);
    if (!r) throw Errors.notFound('Invitation not found.');
    if (r.accepted_at) throw new AppError('conflict', 'This invitation was already accepted. Disable the member instead.', 409);
    if (r.revoked_at) return; // already revoked: nothing to do, nothing to audit
    if (!isSubset(invitePermissions(r), mine)) throw outranked();
    await db.run('UPDATE staff_invites SET revoked_at = ?, enrolment_secret_enc = NULL WHERE id = ?', nowIso(), r.id);
    await ctx.audit.record('admin.staff.invite_revoked', actor, { staffId: a.staff.id, inviteId: r.id });
  });
  return loadDto(ctx, rawId);
}

// ── for the invitee (no session) ────────────────────────────────────────────
async function byToken(ctx: Ctx, token: string): Promise<InviteRow | null> {
  const hash = sha256(token);
  const row = await ctx.db.one<InviteRow>(`SELECT ${COLUMNS} FROM staff_invites i WHERE i.token_hash = ?`, hash);
  return row && safeEqual(row.token_hash, hash) ? row : null;
}

/**
 * The first screen of the link: who invited you, what you will be able to do, and the authenticator to enrol (a secret generated here, kept encrypted,
 * the same on every call until the invitation is accepted). Nothing is changed for the invitation except that secret.
 */
export async function startInvite(ctx: Ctx, token: string): Promise<InviteStartResponse> {
  const row = await byToken(ctx, token);
  if (!row || inviteStatus(row) !== 'pending' || Number(row.attempts) >= INVITE_MAX_CODE_ATTEMPTS) throw invalidLink();
  let secret: string;
  if (row.enrolment_secret_enc) secret = decryptField(ctx.env.encryptionKey, row.enrolment_secret_enc, aadOf(row.id));
  else {
    const fresh = generateTotpSecret();
    // Compare-and-swap: of two first opens at once, one secret wins and both read that one.
    await ctx.db.run(
      'UPDATE staff_invites SET enrolment_secret_enc = ? WHERE id = ? AND enrolment_secret_enc IS NULL AND accepted_at IS NULL AND revoked_at IS NULL',
      encryptField(ctx.env.encryptionKey, fresh, aadOf(row.id)),
      row.id,
    );
    const again = await ctx.db.one<{ enrolment_secret_enc: string | null }>(
      'SELECT enrolment_secret_enc FROM staff_invites WHERE id = ?',
      row.id,
    );
    if (!again?.enrolment_secret_enc) throw invalidLink();
    secret = decryptField(ctx.env.encryptionKey, again.enrolment_secret_enc, aadOf(row.id));
  }
  const inviter = await ctx.db.one<{ name: string }>('SELECT name FROM staff_users WHERE id = ?', row.created_by);
  const uri = staffTotpUri(row.email, secret);
  return {
    email: row.email,
    invitedBy: inviter?.name ?? 'An administrator',
    role: row.role,
    permissions: invitePermissions(row),
    expiresAt: row.expires_at,
    enrolment: { secret, otpauthUri: uri, qr: await totpQr(uri) },
  };
}

/** Cancels an invitation whose code budget is used up (someone is guessing). */
async function killInvite(ctx: Ctx, row: InviteRow, reason: string): Promise<void> {
  const r = await ctx.db.run(
    'UPDATE staff_invites SET revoked_at = ?, enrolment_secret_enc = NULL WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL',
    nowIso(),
    row.id,
  );
  if (r.changes === 1) await ctx.audit.record('admin.staff.invite_revoked', {}, { inviteId: row.id, reason });
}

/**
 * Turns an invitation into a staff member. Order: the link is valid → the password is acceptable (no attempt used up) → ONE attempt of the code budget
 * is claimed BEFORE the code is looked at (parallel guesses together never exceed the budget) → the code is checked against the enrolled secret → ONE
 * transaction, under the invitation's row lock, creates the member and closes the invitation. The member is NOT signed in.
 */
export async function acceptInvite(
  ctx: Ctx,
  actor: { ip: string | null; userAgent: string | null },
  body: InviteAcceptRequest,
): Promise<{ email: string }> {
  const { db } = ctx;
  const row = await byToken(ctx, body.token);
  if (!row || inviteStatus(row) !== 'pending' || Number(row.attempts) >= INVITE_MAX_CODE_ATTEMPTS || !row.enrolment_secret_enc)
    throw invalidLink();
  const problem = passwordProblem(body.password, { email: row.email, firstName: body.name.split(' ')[0] ?? '', lastName: '' });
  if (problem) throw new AppError('weak_password', problem, 400, { password: problem });

  const claimed = await db.one<{ attempts: number }>(
    'UPDATE staff_invites SET attempts = attempts + 1 WHERE id = ? AND attempts < ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? RETURNING attempts',
    row.id,
    INVITE_MAX_CODE_ATTEMPTS,
    nowIso(),
  );
  if (!claimed) {
    await killInvite(ctx, row, 'too_many_codes');
    throw invalidLink();
  }
  const secret = decryptField(ctx.env.encryptionKey, row.enrolment_secret_enc, aadOf(row.id));
  const step = checkTotp(secret, body.code, null);
  if (step === null) {
    if (Number(claimed.attempts) >= INVITE_MAX_CODE_ATTEMPTS) await killInvite(ctx, row, 'too_many_codes');
    throw new AppError('mfa_invalid', 'That code is not valid. Check the app and try again.', 400, { code: 'That code is not valid' });
  }

  const hash = await hashPassword(ctx.env.peppers, body.password); // slow and CPU-bound: done before the transaction, never inside the lock
  const staffId = newId('stf');
  const at = nowIso();
  let perms: StaffPermission[] = [];
  let invitedBy = '';
  try {
    await db.tx(async () => {
      await db.run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ADMIN_LOCK);
      const r = await db.one<InviteRow>(`SELECT ${COLUMNS} FROM staff_invites i WHERE i.id = ? FOR UPDATE`, row.id);
      if (!r || inviteStatus(r) !== 'pending') throw invalidLink(); // revoked, expired or accepted while we were busy
      perms = invitePermissions(r);
      const inviter = await db.one<{ name: string }>('SELECT name FROM staff_users WHERE id = ?', r.created_by);
      invitedBy = inviter?.name ?? 'An administrator';
      const role = roleFor(perms);
      await db.run(
        `INSERT INTO staff_users (id, email, name, role, permissions, password_hash, password_changed_at, must_change_password, mfa_secret_enc, mfa_last_step, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,0,?,?,?,?)`,
        staffId,
        r.email,
        body.name,
        role,
        JSON.stringify(perms),
        hash,
        at,
        encryptField(ctx.env.encryptionKey, secret, `staff:${staffId}:mfa`),
        step, // the code just used counts as spent: it cannot be replayed to sign in
        at,
        r.created_by,
      );
      await db.run(
        'UPDATE staff_invites SET accepted_at = ?, accepted_staff_id = ?, enrolment_secret_enc = NULL WHERE id = ?',
        at,
        staffId,
        r.id,
      );
      await ctx.audit.record('admin.staff.invite_accepted', actor, { staffId, inviteId: r.id, role, permissions: perms });
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError('conflict', 'This address already belongs to a staff member.', 409);
    throw e;
  }
  notifyJoined(ctx, {
    memberName: body.name,
    memberEmail: row.email,
    invitedByName: invitedBy,
    permissions: perms,
    at,
    inviterId: row.created_by,
  });
  return { email: row.email };
}

/** Tells the inviter and every active full-access member. Fire and forget: a mail problem never undoes the acceptance. */
function notifyJoined(
  ctx: Ctx,
  d: {
    memberName: string;
    memberEmail: string;
    invitedByName: string;
    permissions: readonly StaffPermission[];
    at: string;
    inviterId: string;
  },
): void {
  void (async () => {
    try {
      const people = await ctx.db.all<{ email: string; name: string }>(
        "SELECT email, name FROM staff_users WHERE disabled_at IS NULL AND (role = 'admin' OR id = ?)",
        d.inviterId,
      );
      for (const m of people) void ctx.mailer.send(staffJoinedMail(m.email, m.name, ctx.env.origins[0]!, d)).catch(() => undefined);
    } catch {
      /* never blocks the acceptance */
    }
  })();
}
