import {
  INVITE_MAX_CODE_ATTEMPTS,
  INVITE_MAX_SENDS,
  INVITE_RESEND_COOLDOWN_SECONDS,
  MAX_PENDING_TEAM_INVITES,
  MAX_TEAM_MEMBERS,
  PRIVACY_VERSION,
  TEAM_INVITE_TTL_HOURS,
  isSubset,
  teamLabelFor,
  teamRoleFor,
  type TeamInviteAcceptRequest,
  type TeamInviteCreate,
  type TeamInviteDto,
  type TeamInviteSentDto,
  type TeamInviteStartResponse,
  type TeamPermission,
  TERMS_VERSION,
} from '@cashew/shared';
import { isUniqueViolation } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { decryptField, encryptField, randomToken, safeEqual, sha256 } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { hashPassword, passwordProblem } from '../../lib/password.js';
import type { AuthContext, UserRow } from '../../lib/session.js';
import { teamInviteExistingMail, teamInviteMail, teamJoinedMail } from '../../lib/team-mails.js';
import { checkTotp, generateTotpSecret, totpQr, totpUri } from '../../lib/totp.js';
import { LoginGuard } from '../auth/service.js';
import {
  checkGrant,
  fullName,
  invitePermissions,
  inviteStatus,
  livePermissions,
  noTeamAccess,
  nowIso,
  outranked,
  TEAM_INVITE_ID,
  teamManagers,
} from './access.js';
import { INVITE_COLUMNS, loadInviteDto, type Actor, type InviteRow } from './members.js';
import { claimStep, clearCodeFailures, requireUserCode, wrongTeamCode } from './second-factor.js';

/**
 * Invitations to a merchant account (ADR-0026). A person who may manage the team names an address and the access it gets; the invitee receives a
 * single-use link, chooses a password and enrols an authenticator, and becomes a member of THAT account with exactly that access. Nothing here signs
 * anyone in.
 *
 *  - The link carries a 256-bit token in its URL FRAGMENT; only its SHA-256 is stored. The token is never returned to the person who created the
 *    invitation, logged, audited or put in a query string.
 *  - Everything a refusal says to the invitee is the same for an unknown, used, revoked and expired link: nobody learns which.
 *  - Whoever creates an invitation is never told whether the address already has a Cash.ew account elsewhere (that would let any merchant probe which
 *    addresses are customers): the invitation looks the same, and the address's owner gets a notice instead of a link.
 *  - Accepting spends ONE transaction under the invitation's row lock: of any number of parallel accepts, or an accept racing a revoke, exactly one
 *    outcome happens, and a revoked or expired invitation can never create a member.
 */
const TTL_MS = TEAM_INVITE_TTL_HOURS * 3_600_000;
const aadOf = (inviteId: string) => `team-invite:${inviteId}:mfa`;
const invalidLink = () => new AppError('token_invalid', 'This invitation link is not valid or has expired.', 400);
const link = (ctx: Ctx, token: string) => `${ctx.env.origins[0]}/invite#token=${token}`;

/** Sends the invitation mail. False = it could not be sent (the caller says so; the invitation still exists and can be re-sent). */
async function deliver(
  ctx: Ctx,
  d: { to: string; token: string; inviterName: string; permissions: readonly TeamPermission[]; expiresAt: string; hasOwnAccount: boolean },
): Promise<boolean> {
  try {
    const origin = ctx.env.origins[0]!;
    await ctx.mailer.send(
      d.hasOwnAccount
        ? teamInviteExistingMail(d.to, origin, { inviterName: d.inviterName })
        : teamInviteMail(d.to, origin, {
            link: link(ctx, d.token),
            inviterName: d.inviterName,
            permissions: d.permissions,
            expiresAt: d.expiresAt,
          }),
    );
    return true;
  } catch (e) {
    ctx.log.warn({ err: (e as Error)?.name }, 'team invitation e-mail could not be sent');
    return false;
  }
}

/** Does this address already belong to a user of ANOTHER account (or to an active user here)? Decides what the mail says, never what the response says. */
async function holderOf(ctx: Ctx, accountId: string, email: string) {
  const u = await ctx.db.one<Pick<UserRow, 'id' | 'account_id' | 'disabled_at'>>(
    'SELECT id, account_id, disabled_at FROM users WHERE lower(email) = lower(?)',
    email,
  );
  if (!u) return { kind: 'none' as const };
  if (u.account_id !== accountId) return { kind: 'elsewhere' as const };
  return u.disabled_at ? { kind: 'removed' as const } : { kind: 'active' as const };
}

async function activeCount(ctx: Ctx, accountId: string) {
  const r = await ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM users WHERE account_id = ? AND disabled_at IS NULL', accountId);
  return Number(r!.n);
}
async function pendingCount(ctx: Ctx, accountId: string) {
  const r = await ctx.db.one<{ n: number }>(
    'SELECT COUNT(*) AS n FROM team_invites WHERE account_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?',
    accountId,
    nowIso(),
  );
  return Number(r!.n);
}

/**
 * Creates an invitation and e-mails it. Order: the request is valid and within what the inviter holds (no code is spent on a refused request) → the
 * inviter's authenticator code is CHECKED (and the lockout counted) → ONE transaction spends the code and writes the invitation and the audit entry.
 */
export async function createInvite(ctx: Ctx, a: AuthContext, actor: Actor, body: TeamInviteCreate): Promise<TeamInviteSentDto> {
  const { db } = ctx;
  const perms = checkGrant(body.permissions, a.permissions, body.confirmFullAccess);
  const email = body.email;
  if (email.toLowerCase() === a.user.email.toLowerCase()) throw new AppError('conflict', 'That is your own address.', 409);
  const holder = await holderOf(ctx, a.account.id, email);
  if (holder.kind === 'active') throw new AppError('conflict', 'This person is already on your team.', 409);
  if ((await pendingCount(ctx, a.account.id)) >= MAX_PENDING_TEAM_INVITES)
    throw new AppError('conflict', `There are already ${MAX_PENDING_TEAM_INVITES} pending invitations. Revoke some first.`, 409);
  if ((await activeCount(ctx, a.account.id)) + (await pendingCount(ctx, a.account.id)) >= MAX_TEAM_MEMBERS)
    throw new AppError('conflict', `An account can have up to ${MAX_TEAM_MEMBERS} people, counting pending invitations.`, 409);
  if (!(await new LoginGuard(db).throttle('team-invite', a.account.id, 30, 3_600_000)))
    throw new AppError('rate_limited', 'Too many invitations. Please wait a while and try again.', 429, undefined, {
      'retry-after': '600',
    });

  const step = await requireUserCode(ctx, a.user, body.totpCode, () =>
    ctx.audit.record('team.code_failed', { ...actor, accountId: a.account.id, userId: a.user.id }, { action: 'invite' }),
  );
  const token = randomToken(32);
  const id = newId('inv');
  const now = nowIso();
  const expiresAt = new Date(Date.now() + TTL_MS).toISOString();
  const role = teamRoleFor(perms);
  try {
    await db.tx(async () => {
      if (!(await claimStep(ctx, a.user.id, step))) throw wrongTeamCode(); // spent by a parallel request: only one wins
      const mineNow = await livePermissions(db, a.user.id); // access removed while this request was in flight: it cannot finish
      if (!mineNow.includes('team:manage') || !isSubset(perms, mineNow)) throw noTeamAccess();
      // An invitation that ran out of time no longer blocks a new one for the same address.
      await db.run(
        `UPDATE team_invites SET revoked_at = ?, enrolment_secret_enc = NULL
          WHERE account_id = ? AND lower(email) = lower(?) AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= ?`,
        now,
        a.account.id,
        email,
        now,
      );
      await db.run(
        `INSERT INTO team_invites (id, account_id, email, permissions, role, token_hash, expires_at, created_by, created_at, last_sent_at, send_count, attempts)
         VALUES (?,?,?,?,?,?,?,?,?,?,1,0)`,
        id,
        a.account.id,
        email,
        JSON.stringify(perms),
        role,
        sha256(token),
        expiresAt,
        a.user.id,
        now,
        now,
      );
      await ctx.audit.record(
        'team.invited',
        { ...actor, accountId: a.account.id, userId: a.user.id },
        { inviteId: id, role, permissions: perms },
      );
    });
  } catch (e) {
    if (isUniqueViolation(e))
      throw new AppError('conflict', 'There is already a pending invitation for this address. Re-send or revoke it.', 409);
    throw e;
  }
  await clearCodeFailures(ctx, a.user.id);
  const emailSent = await deliver(ctx, {
    to: email,
    token,
    inviterName: fullName(a.user),
    permissions: perms,
    expiresAt,
    hasOwnAccount: holder.kind === 'elsewhere',
  });
  return { ...(await loadInviteDto(ctx, a.account.id, id)), emailSent };
}

/** A new link (the old one stops working at once) and a new authenticator enrolment. Throttled, and capped per invitation. */
export async function resendInvite(ctx: Ctx, a: AuthContext, actor: Actor, rawId: string): Promise<TeamInviteSentDto> {
  if (!TEAM_INVITE_ID.test(rawId)) throw Errors.notFound('Invitation not found.');
  const { db } = ctx;
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + TTL_MS).toISOString();
  const row = await db.tx(async () => {
    const mine = await livePermissions(db, a.user.id);
    if (!mine.includes('team:manage')) throw noTeamAccess();
    const r = await db.one<InviteRow>(
      `SELECT ${INVITE_COLUMNS} FROM team_invites i WHERE i.id = ? AND i.account_id = ? FOR UPDATE`,
      rawId,
      a.account.id,
    );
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
    // The enrolment is cleared too: whoever saw the old link must not hold the authenticator secret of the new one.
    await db.run(
      'UPDATE team_invites SET token_hash = ?, expires_at = ?, last_sent_at = ?, send_count = send_count + 1, attempts = 0, enrolment_secret_enc = NULL WHERE id = ?',
      sha256(token),
      expiresAt,
      nowIso(),
      r.id,
    );
    await ctx.audit.record('team.invite_resent', { ...actor, accountId: a.account.id, userId: a.user.id }, { inviteId: r.id });
    return r;
  });
  const holder = await holderOf(ctx, a.account.id, row.email);
  const emailSent = await deliver(ctx, {
    to: row.email,
    token,
    inviterName: fullName(a.user),
    permissions: invitePermissions(row),
    expiresAt,
    hasOwnAccount: holder.kind === 'elsewhere',
  });
  return { ...(await loadInviteDto(ctx, a.account.id, row.id)), emailSent };
}

/** Cancels an open invitation (idempotent). An accepted one cannot be revoked: remove the member instead. */
export async function revokeInvite(ctx: Ctx, a: AuthContext, actor: Actor, rawId: string): Promise<TeamInviteDto> {
  if (!TEAM_INVITE_ID.test(rawId)) throw Errors.notFound('Invitation not found.');
  const { db } = ctx;
  await db.tx(async () => {
    const mine = await livePermissions(db, a.user.id);
    if (!mine.includes('team:manage')) throw noTeamAccess();
    const r = await db.one<InviteRow>(
      `SELECT ${INVITE_COLUMNS} FROM team_invites i WHERE i.id = ? AND i.account_id = ? FOR UPDATE`,
      rawId,
      a.account.id,
    );
    if (!r) throw Errors.notFound('Invitation not found.');
    if (r.accepted_at) throw new AppError('conflict', 'This invitation was already accepted. Remove the member instead.', 409);
    if (r.revoked_at) return; // already revoked: nothing to do, nothing to audit
    if (!isSubset(invitePermissions(r), mine)) throw outranked();
    await db.run('UPDATE team_invites SET revoked_at = ?, enrolment_secret_enc = NULL WHERE id = ?', nowIso(), r.id);
    await ctx.audit.record('team.invite_revoked', { ...actor, accountId: a.account.id, userId: a.user.id }, { inviteId: r.id });
  });
  return loadInviteDto(ctx, a.account.id, rawId);
}

// ── for the invitee (no session) ────────────────────────────────────────────
async function byToken(ctx: Ctx, token: string): Promise<InviteRow | null> {
  const hash = sha256(token);
  const row = await ctx.db.one<InviteRow>(`SELECT ${INVITE_COLUMNS} FROM team_invites i WHERE i.token_hash = ?`, hash);
  return row && safeEqual(row.token_hash, hash) ? row : null;
}

/**
 * The first screen of the link: who invited you, what you will be able to do, and the authenticator to enrol (a secret generated here, kept encrypted,
 * the same on every call until the invitation is accepted). Nothing is changed for the invitation except that secret.
 */
export async function startInvite(ctx: Ctx, token: string): Promise<TeamInviteStartResponse> {
  const row = await byToken(ctx, token);
  if (!row || inviteStatus(row) !== 'pending' || Number(row.attempts) >= INVITE_MAX_CODE_ATTEMPTS) throw invalidLink();
  let secret: string;
  if (row.enrolment_secret_enc) secret = decryptField(ctx.env.encryptionKey, row.enrolment_secret_enc, aadOf(row.id));
  else {
    const fresh = generateTotpSecret();
    // Compare-and-swap: of two first opens at once, one secret wins and both read that one.
    await ctx.db.run(
      'UPDATE team_invites SET enrolment_secret_enc = ? WHERE id = ? AND enrolment_secret_enc IS NULL AND accepted_at IS NULL AND revoked_at IS NULL',
      encryptField(ctx.env.encryptionKey, fresh, aadOf(row.id)),
      row.id,
    );
    const again = await ctx.db.one<{ enrolment_secret_enc: string | null }>(
      'SELECT enrolment_secret_enc FROM team_invites WHERE id = ?',
      row.id,
    );
    if (!again?.enrolment_secret_enc) throw invalidLink();
    secret = decryptField(ctx.env.encryptionKey, again.enrolment_secret_enc, aadOf(row.id));
  }
  const inviter = await ctx.db.one<Pick<UserRow, 'first_name' | 'last_name'>>(
    'SELECT first_name, last_name FROM users WHERE id = ?',
    row.created_by,
  );
  const uri = totpUri(row.email, secret);
  const permissions = invitePermissions(row);
  return {
    email: row.email,
    invitedBy: inviter ? fullName(inviter) : 'The account owner',
    label: teamLabelFor(row.role, permissions),
    permissions,
    expiresAt: row.expires_at,
    enrolment: { secret, otpauthUri: uri, qr: await totpQr(uri) },
  };
}

/** Cancels an invitation whose code budget is used up (someone is guessing). */
async function killInvite(ctx: Ctx, row: InviteRow, reason: string): Promise<void> {
  const r = await ctx.db.run(
    'UPDATE team_invites SET revoked_at = ?, enrolment_secret_enc = NULL WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL',
    nowIso(),
    row.id,
  );
  if (r.changes === 1) await ctx.audit.record('team.invite_revoked', { accountId: row.account_id }, { inviteId: row.id, reason });
}

/**
 * Turns an invitation into a member. Order: the link is valid → the password is acceptable (no attempt used up) → ONE attempt of the code budget is
 * claimed BEFORE the code is looked at (parallel guesses together never exceed the budget) → the code is checked against the enrolled secret → ONE
 * transaction, under the invitation's row lock, creates the member (or re-activates a removed one of the SAME account) and closes the invitation.
 * The member is NOT signed in. The mailbox is proved by the link itself, so the address counts as verified.
 */
export async function acceptInvite(ctx: Ctx, actor: Actor, body: TeamInviteAcceptRequest): Promise<{ email: string }> {
  const { db } = ctx;
  const row = await byToken(ctx, body.token);
  if (!row || inviteStatus(row) !== 'pending' || Number(row.attempts) >= INVITE_MAX_CODE_ATTEMPTS || !row.enrolment_secret_enc)
    throw invalidLink();
  const problem = passwordProblem(body.password, { email: row.email, firstName: body.firstName, lastName: body.lastName });
  if (problem) throw new AppError('weak_password', problem, 400, { password: problem });

  const claimed = await db.one<{ attempts: number }>(
    'UPDATE team_invites SET attempts = attempts + 1 WHERE id = ? AND attempts < ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? RETURNING attempts',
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
  const mfaEnc = (userId: string) => encryptField(ctx.env.encryptionKey, secret, `user:${userId}:mfa`);
  const at = nowIso();
  let perms: TeamPermission[] = [];
  let invitedBy = '';
  let userId = '';
  try {
    await db.tx(async () => {
      const r = await db.one<InviteRow>(`SELECT ${INVITE_COLUMNS} FROM team_invites i WHERE i.id = ? FOR UPDATE`, row.id);
      if (!r || inviteStatus(r) !== 'pending') throw invalidLink(); // revoked, expired or accepted while we were busy
      perms = invitePermissions(r);
      const inviter = await db.one<Pick<UserRow, 'first_name' | 'last_name'>>(
        'SELECT first_name, last_name FROM users WHERE id = ?',
        r.created_by,
      );
      invitedBy = inviter ? fullName(inviter) : 'The account owner';
      // Room on the account, counted under the lock of its invitation row only (invitations of one account are few; the limit is a guard rail, not money).
      if ((await activeCount(ctx, r.account_id)) >= MAX_TEAM_MEMBERS) throw invalidLink();
      const existing = await db.one<Pick<UserRow, 'id' | 'account_id' | 'disabled_at'>>(
        'SELECT id, account_id, disabled_at FROM users WHERE lower(email) = lower(?) FOR UPDATE',
        r.email,
      );
      if (existing) {
        // Only a person REMOVED from this very account can come back; anyone else's address is taken, and the answer is the same as for a dead link.
        if (existing.account_id !== r.account_id || !existing.disabled_at) throw invalidLink();
        userId = existing.id;
        await db.run(
          `UPDATE users SET first_name = ?, last_name = ?, phone = ?, password_hash = ?, password_changed_at = ?, email_verified_at = ?,
                  mfa_secret_enc = ?, mfa_pending_enc = NULL, mfa_enabled_at = ?, mfa_last_step = ?, team_role = ?, team_permissions = ?,
                  disabled_at = NULL, invited_by = ?, terms_accepted_at = ?, terms_version = ?, privacy_version = ?, updated_at = ? WHERE id = ?`,
          body.firstName,
          body.lastName,
          body.phone,
          hash,
          at,
          at,
          mfaEnc(userId),
          at,
          step,
          r.role,
          JSON.stringify(perms),
          r.created_by,
          at,
          TERMS_VERSION,
          PRIVACY_VERSION,
          at,
          userId,
        );
        await db.run('DELETE FROM mfa_backup_codes WHERE user_id = ?', userId); // codes of the previous time on the team are void
      } else {
        userId = newId('usr');
        await db.run(
          `INSERT INTO users (id, account_id, email, first_name, last_name, phone, password_hash, password_changed_at, email_verified_at,
                              mfa_secret_enc, mfa_enabled_at, mfa_last_step, team_role, team_permissions, invited_by,
                              terms_accepted_at, terms_version, privacy_version, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          userId,
          r.account_id,
          r.email,
          body.firstName,
          body.lastName,
          body.phone,
          hash,
          at,
          at,
          mfaEnc(userId),
          at,
          step, // the code just used counts as spent: it cannot be replayed to sign in
          r.role,
          JSON.stringify(perms),
          r.created_by,
          at,
          TERMS_VERSION,
          PRIVACY_VERSION,
          at,
          at,
        );
      }
      await db.run(
        'UPDATE team_invites SET accepted_at = ?, accepted_user_id = ?, enrolment_secret_enc = NULL WHERE id = ?',
        at,
        userId,
        r.id,
      );
      await ctx.audit.record(
        'team.invite_accepted',
        { ...actor, accountId: r.account_id, userId },
        { inviteId: r.id, role: r.role, permissions: perms },
      );
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw invalidLink(); // the address was taken while we were busy: same answer as a dead link
    throw e;
  }
  notifyJoined(
    ctx,
    row.account_id,
    { memberName: `${body.firstName} ${body.lastName}`.trim(), memberEmail: row.email, invitedByName: invitedBy, permissions: perms, at },
    userId,
  );
  return { email: row.email };
}

/** Tells the owner and everyone who manages the team. Fire and forget: a mail problem never undoes the acceptance. */
function notifyJoined(
  ctx: Ctx,
  accountId: string,
  d: { memberName: string; memberEmail: string; invitedByName: string; permissions: readonly TeamPermission[]; at: string },
  newUserId: string,
): void {
  void (async () => {
    try {
      for (const m of await teamManagers(ctx.db, accountId))
        if (m.id !== newUserId) void ctx.mailer.send(teamJoinedMail(m.email, m.first_name, ctx.env.origins[0]!, d)).catch(() => undefined);
    } catch {
      /* never blocks the acceptance */
    }
  })();
}
