import {
  MAX_PENDING_TEAM_INVITES,
  MAX_TEAM_MEMBERS,
  isSubset,
  teamLabelFor,
  teamRoleFor,
  type TeamInviteDto,
  type TeamMemberDto,
  type TeamOverviewDto,
  type TeamPermissionsUpdate,
  type TeamRemove,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors } from '../../lib/errors.js';
import { permissionsOfUser, type AuthContext, type UserRow } from '../../lib/session.js';
import { teamAccessChangedMail, teamRemovedMail } from '../../lib/team-mails.js';
import {
  checkGrant,
  fullName,
  invitePermissions,
  inviteStatus,
  livePermissions,
  noTeamAccess,
  nowIso,
  outranked,
  USER_ID,
} from './access.js';
import { claimStep, clearCodeFailures, requireUserCode, wrongTeamCode } from './second-factor.js';

export interface Actor {
  ip: string | null;
  userAgent: string | null;
}

type MemberRow = Pick<
  UserRow,
  | 'id'
  | 'account_id'
  | 'email'
  | 'first_name'
  | 'last_name'
  | 'team_role'
  | 'team_permissions'
  | 'disabled_at'
  | 'mfa_enabled_at'
  | 'last_login_at'
  | 'created_at'
>;
const MEMBER_COLUMNS =
  'id, account_id, email, first_name, last_name, team_role, team_permissions, disabled_at, mfa_enabled_at, last_login_at, created_at';

export const toMemberDto = (u: MemberRow, viewerId: string): TeamMemberDto => {
  const permissions = permissionsOfUser(u);
  return {
    id: u.id,
    email: u.email,
    name: fullName(u),
    role: u.team_role,
    label: teamLabelFor(u.team_role, permissions),
    permissions,
    you: u.id === viewerId,
    mfaEnabled: !!u.mfa_enabled_at,
    joinedAt: u.created_at,
    lastLoginAt: u.last_login_at,
  };
};

export interface InviteRow {
  id: string;
  account_id: string;
  email: string;
  permissions: string;
  role: 'admin' | 'member';
  token_hash: string;
  expires_at: string;
  created_by: string;
  created_at: string;
  last_sent_at: string;
  send_count: number;
  attempts: number;
  enrolment_secret_enc: string | null;
  accepted_at: string | null;
  accepted_user_id: string | null;
  revoked_at: string | null;
}
type InviteListRow = InviteRow & { inviter_first: string; inviter_last: string };
export const INVITE_COLUMNS = `i.id, i.account_id, i.email, i.permissions, i.role, i.token_hash, i.expires_at, i.created_by, i.created_at, i.last_sent_at,
  i.send_count, i.attempts, i.enrolment_secret_enc, i.accepted_at, i.accepted_user_id, i.revoked_at`;

export const toInviteDto = (r: InviteListRow): TeamInviteDto => {
  const permissions = invitePermissions(r);
  return {
    id: r.id,
    email: r.email,
    permissions,
    role: r.role,
    label: teamLabelFor(r.role, permissions),
    status: inviteStatus(r),
    invitedBy: `${r.inviter_first} ${r.inviter_last}`.trim(),
    createdAt: r.created_at,
    lastSentAt: r.last_sent_at,
    sendCount: Number(r.send_count),
    expiresAt: r.expires_at,
    acceptedAt: r.accepted_at,
  };
};

export async function loadInviteDto(ctx: Ctx, accountId: string, id: string): Promise<TeamInviteDto> {
  const row = await ctx.db.one<InviteListRow>(
    `SELECT ${INVITE_COLUMNS}, u.first_name AS inviter_first, u.last_name AS inviter_last
       FROM team_invites i JOIN users u ON u.id = i.created_by WHERE i.id = ? AND i.account_id = ?`,
    id,
    accountId,
  );
  if (!row) throw Errors.notFound('Invitation not found.');
  return toInviteDto(row);
}

/** The people on the account, the invitations that are not accepted yet (the accepted ones ARE members now) and the limits. */
export async function getTeam(ctx: Ctx, a: AuthContext): Promise<TeamOverviewDto> {
  const members = await ctx.db.all<MemberRow>(
    `SELECT ${MEMBER_COLUMNS} FROM users WHERE account_id = ? AND disabled_at IS NULL
      ORDER BY (team_role = 'owner') DESC, created_at, id`,
    a.account.id,
  );
  const invites = await ctx.db.all<InviteListRow>(
    `SELECT ${INVITE_COLUMNS}, u.first_name AS inviter_first, u.last_name AS inviter_last
       FROM team_invites i JOIN users u ON u.id = i.created_by
      WHERE i.account_id = ? AND i.accepted_at IS NULL ORDER BY i.created_at DESC, i.id DESC LIMIT 50`,
    a.account.id,
  );
  return {
    members: members.map((m) => toMemberDto(m, a.user.id)),
    invites: invites.map(toInviteDto),
    limits: { maxMembers: MAX_TEAM_MEMBERS, maxPendingInvites: MAX_PENDING_TEAM_INVITES },
  };
}

/** The member to act on: of THIS account, still active. Anything else is "not found" (an id of another account looks like no id at all). */
async function targetOf(ctx: Ctx, accountId: string, rawId: string, forUpdate = false): Promise<MemberRow> {
  if (!USER_ID.test(rawId)) throw Errors.notFound('Team member not found.');
  const row = await ctx.db.one<MemberRow>(
    `SELECT ${MEMBER_COLUMNS} FROM users WHERE id = ? AND account_id = ? AND disabled_at IS NULL${forUpdate ? ' FOR UPDATE' : ''}`,
    rawId,
    accountId,
  );
  if (!row) throw Errors.notFound('Team member not found.');
  return row;
}

/** A person's own access, the owner's, or someone with access the actor does not have: none of these can be touched. */
function assertManageable(a: AuthContext, target: Pick<MemberRow, 'id' | 'team_role' | 'team_permissions'>, mine: readonly string[]) {
  if (target.id === a.user.id) throw new AppError('conflict', 'You cannot change your own access.', 409);
  if (target.team_role === 'owner') throw new AppError('forbidden', 'The access of the account owner cannot be changed.', 403);
  if (!isSubset(permissionsOfUser(target), mine)) throw outranked();
}

/**
 * Changes what a member may do. Rules: not your own access; never the owner's; only members whose access lies within yours; never more than you hold;
 * full access only with the typed word; a fresh single-use authenticator code, spent in the same transaction as the change. It applies at once (the
 * permissions are read from the database on every request), is audited with the lists before and after, and the member is told.
 */
export async function setMemberPermissions(
  ctx: Ctx,
  a: AuthContext,
  actor: Actor,
  rawId: string,
  body: TeamPermissionsUpdate,
): Promise<TeamMemberDto> {
  const { db } = ctx;
  const next = checkGrant(body.permissions, a.permissions, body.confirmFullAccess);
  const target = await targetOf(ctx, a.account.id, rawId);
  assertManageable(a, target, a.permissions);

  const step = await requireUserCode(ctx, a.user, body.totpCode, () =>
    ctx.audit.record('team.code_failed', { ...actor, accountId: a.account.id, userId: a.user.id }, { action: 'permissions' }),
  );
  const before = await db.tx(async () => {
    if (!(await claimStep(ctx, a.user.id, step))) throw wrongTeamCode(); // spent by a parallel request: only one wins
    const row = await targetOf(ctx, a.account.id, rawId, true);
    // Re-read under the lock: the actor's own access may have changed since the request started, and so may the target's.
    const mineNow = await livePermissions(db, a.user.id);
    if (!mineNow.includes('team:manage') || !isSubset(next, mineNow)) throw noTeamAccess();
    assertManageable(a, row, mineNow);
    const was = permissionsOfUser(row);
    await db.run(
      'UPDATE users SET team_role = ?, team_permissions = ?, updated_at = ? WHERE id = ?',
      teamRoleFor(next),
      JSON.stringify(next),
      nowIso(),
      row.id,
    );
    await ctx.audit.record(
      'team.permissions_changed',
      { ...actor, accountId: a.account.id, userId: a.user.id },
      { memberId: row.id, before: was, after: next },
    );
    return row;
  });
  await clearCodeFailures(ctx, a.user.id);
  void ctx.mailer
    .send(
      teamAccessChangedMail(before.email, before.first_name, ctx.env.origins[0]!, {
        byName: fullName(a.user),
        permissions: next,
        at: nowIso(),
      }),
    )
    .catch(() => undefined);
  return toMemberDto(await targetOf(ctx, a.account.id, rawId), a.user.id);
}

/**
 * Removes a member: they can no longer sign in, every session of theirs ends at once, and a pending password-reset or sign-in step is void. The row stays
 * (the audit trail and the records they created keep naming them). Same rules as a change of access, and the same authenticator code.
 */
export async function removeMember(ctx: Ctx, a: AuthContext, actor: Actor, rawId: string, body: TeamRemove): Promise<{ ok: true }> {
  const { db } = ctx;
  const target = await targetOf(ctx, a.account.id, rawId);
  assertManageable(a, target, a.permissions);
  const step = await requireUserCode(ctx, a.user, body.totpCode, () =>
    ctx.audit.record('team.code_failed', { ...actor, accountId: a.account.id, userId: a.user.id }, { action: 'remove' }),
  );
  const at = nowIso();
  const removed = await db.tx(async () => {
    if (!(await claimStep(ctx, a.user.id, step))) throw wrongTeamCode();
    const row = await targetOf(ctx, a.account.id, rawId, true);
    const mineNow = await livePermissions(db, a.user.id);
    if (!mineNow.includes('team:manage')) throw noTeamAccess();
    assertManageable(a, row, mineNow);
    await db.run('UPDATE users SET disabled_at = ?, updated_at = ? WHERE id = ?', at, at, row.id);
    await db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', at, row.id);
    await db.run('DELETE FROM login_challenges WHERE user_id = ?', row.id);
    await db.run('UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL', at, row.id);
    await ctx.audit.record(
      'team.member_removed',
      { ...actor, accountId: a.account.id, userId: a.user.id },
      { memberId: row.id, role: row.team_role, permissions: permissionsOfUser(row) },
    );
    return row;
  });
  await clearCodeFailures(ctx, a.user.id);
  void ctx.mailer
    .send(teamRemovedMail(removed.email, removed.first_name, ctx.env.origins[0]!, { byName: fullName(a.user), at }))
    .catch(() => undefined);
  return { ok: true };
}
