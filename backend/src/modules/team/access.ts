import {
  FULL_ACCESS_CONFIRMATION,
  closeTeamPermissions,
  isFullTeamAccess,
  isSubset,
  type TeamInviteStatus,
  type TeamPermission,
} from '@cashew/shared';
import type { Db } from '../../db/client.js';
import { AppError, Errors } from '../../lib/errors.js';
import { permissionsOfUser, type UserRow } from '../../lib/session.js';

export const USER_ID = /^usr_[A-Za-z0-9_-]{16,40}$/;
export const TEAM_INVITE_ID = /^inv_[A-Za-z0-9_-]{16,40}$/;

export const nowIso = () => new Date().toISOString();
export const fullName = (u: Pick<UserRow, 'first_name' | 'last_name'>) => `${u.first_name} ${u.last_name}`.trim();

export const outranked = () =>
  new AppError('forbidden', 'This person has access you do not have yourself, so you cannot manage them.', 403);
export const noTeamAccess = () => new AppError('forbidden', 'Your access does not include this.', 403);

/**
 * What may be given: at least one permission, only what the giver holds, and the typed word when it is ALL of them (full access). Returns the closed set (what a
 * permission needs comes with it). Nothing is stored here.
 */
export function checkGrant(
  requested: readonly string[],
  giver: readonly string[],
  confirmFullAccess: string | undefined,
): TeamPermission[] {
  const perms = closeTeamPermissions(requested);
  if (perms.length === 0) throw Errors.validation('Choose at least one permission.', { permissions: 'Choose at least one permission' });
  if (!isSubset(perms, giver))
    throw new AppError('forbidden', 'You can only give access you have yourself.', 403, { permissions: 'Includes access you do not have' });
  if (isFullTeamAccess(perms) && confirmFullAccess?.trim() !== FULL_ACCESS_CONFIRMATION)
    throw Errors.validation(`Type ${FULL_ACCESS_CONFIRMATION} to give full access.`, {
      confirmFullAccess: `Type ${FULL_ACCESS_CONFIRMATION}`,
    });
  return perms;
}

/** The permissions a person holds RIGHT NOW (read from the database, not from the request's copy), or [] for someone removed. */
export async function livePermissions(db: Db, userId: string): Promise<TeamPermission[]> {
  const u = await db.one<Pick<UserRow, 'team_role' | 'team_permissions' | 'disabled_at'>>(
    'SELECT team_role, team_permissions, disabled_at FROM users WHERE id = ?',
    userId,
  );
  return u && !u.disabled_at ? permissionsOfUser(u) : [];
}

/** The permissions stored in an invitation (closed; an unreadable list grants nothing; `admin` = every permission). */
export const invitePermissions = (row: { role: 'admin' | 'member'; permissions: string }): TeamPermission[] => {
  let stored: unknown = [];
  try {
    stored = JSON.parse(row.permissions);
  } catch {
    stored = [];
  }
  return permissionsOfUser({ team_role: row.role, team_permissions: JSON.stringify(Array.isArray(stored) ? stored : []) });
};

/** pending | accepted | expired | revoked. An expiry that cannot be read counts as expired (fail closed). */
export function inviteStatus(
  row: { accepted_at: string | null; revoked_at: string | null; expires_at: string },
  now = Date.now(),
): TeamInviteStatus {
  if (row.accepted_at) return 'accepted';
  if (row.revoked_at) return 'revoked';
  return Date.parse(row.expires_at) > now ? 'pending' : 'expired';
}

/**
 * People of an account who must be told about changes of the team: the owner, every full-access member and everyone who may manage the team.
 *  */
export async function teamManagers(db: Db, accountId: string): Promise<Pick<UserRow, 'id' | 'email' | 'first_name'>[]> {
  const rows = await db.all<Pick<UserRow, 'id' | 'email' | 'first_name' | 'team_role' | 'team_permissions'>>(
    'SELECT id, email, first_name, team_role, team_permissions FROM users WHERE account_id = ? AND disabled_at IS NULL ORDER BY created_at, id',
    accountId,
  );
  return rows.filter((u) => permissionsOfUser(u).includes('team:manage'));
}

/**
 * Who hears about something that concerns the whole account: the owner and every full-access member always, and a `member` only when their access covers
 * what happened (`needs`): the person who may withdraw hears about withdrawals, not the developer. People removed from the team hear nothing.
 */
export async function accountRecipients(
  db: Db,
  accountId: string,
  needs?: TeamPermission,
): Promise<Pick<UserRow, 'id' | 'email' | 'first_name'>[]> {
  const rows = await db.all<Pick<UserRow, 'id' | 'email' | 'first_name' | 'team_role' | 'team_permissions'>>(
    'SELECT id, email, first_name, team_role, team_permissions FROM users WHERE account_id = ? AND disabled_at IS NULL ORDER BY created_at, id',
    accountId,
  );
  return rows.filter((u) => !needs || permissionsOfUser(u).includes(needs));
}
