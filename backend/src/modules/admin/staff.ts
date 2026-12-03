import {
  FULL_ACCESS_CONFIRMATION,
  closePermissions,
  isFullAccess,
  isSubset,
  roleFor,
  type AdminStaffMemberDto,
  type StaffPermissionsUpdate,
  type StaffRole,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors } from '../../lib/errors.js';
import { liveStaffPermissions, staffPermissions } from './access.js';
import { STAFF_ID } from './query.js';
import { clearStaffCodeFailures, claimStaffStep, requireStaffCode, wrongStaffCode } from './second-factor.js';
import type { StaffAuth, StaffSessionService } from './session.js';

interface Row {
  id: string;
  email: string;
  name: string;
  role: StaffRole;
  permissions: string;
  disabled_at: string | null;
  last_login_at: string | null;
  created_at: string;
}
const COLUMNS = 'id, email, name, role, permissions, disabled_at, last_login_at, created_at';
type SignInReset = AdminStaffMemberDto['signInReset'];
const toDto = (r: Row, signInReset: SignInReset = null): AdminStaffMemberDto => ({
  id: r.id,
  email: r.email,
  name: r.name,
  role: r.role,
  permissions: staffPermissions(r),
  disabledAt: r.disabled_at,
  lastLoginAt: r.last_login_at,
  createdAt: r.created_at,
  signInReset,
});

interface OpenResetRow {
  staff_id: string;
  expires_at: string;
  last_sent_at: string;
}
/** The reset of a member's sign-in that is still open (the link was not used and not cancelled): `expired` once its link ran out of time. */
const toReset = (r: OpenResetRow | null | undefined, now = Date.now()): SignInReset =>
  r ? { status: Date.parse(r.expires_at) > now ? 'pending' : 'expired', expiresAt: r.expires_at, lastSentAt: r.last_sent_at } : null;
const OPEN_RESET = 'SELECT staff_id, expires_at, last_sent_at FROM staff_resets WHERE completed_at IS NULL AND revoked_at IS NULL';
export const signInResetOf = async (ctx: Ctx, staffId: string): Promise<SignInReset> =>
  toReset(await ctx.db.one<OpenResetRow>(`${OPEN_RESET} AND staff_id = ?`, staffId));

/** One member as the list shows them (with their open reset, if any). */
export async function loadStaffMember(ctx: Ctx, staffId: string): Promise<AdminStaffMemberDto> {
  const row = await ctx.db.one<Row>(`SELECT ${COLUMNS} FROM staff_users WHERE id = ?`, staffId);
  if (!row) throw Errors.notFound('Staff member not found.');
  return toDto(row, await signInResetOf(ctx, staffId));
}

/** Never selects the password hash, the authenticator secret or anything else secret. */
export async function listStaff(ctx: Ctx): Promise<AdminStaffMemberDto[]> {
  const [rows, resets] = await Promise.all([
    ctx.db.all<Row>(`SELECT ${COLUMNS} FROM staff_users ORDER BY created_at, id`),
    ctx.db.all<OpenResetRow>(OPEN_RESET),
  ]);
  const byMember = new Map(resets.map((r) => [r.staff_id, r]));
  return rows.map((r) => toDto(r, toReset(byMember.get(r.id))));
}

/** Two admins disabling each other (or one removing the other's access) at the same moment must not leave the console without an admin: the check runs under this lock. */
export const ADMIN_LOCK = 'cashew.staff.admins';

const outranked = () => new AppError('forbidden', 'This member has access you do not have yourself, so you cannot manage them.', 403);

export async function setStaffDisabled(
  ctx: Ctx,
  sessions: StaffSessionService,
  actor: { id: string; ip: string | null; userAgent: string | null },
  targetId: string,
  disabled: boolean,
  /** What the acting member holds: they can only manage members whose access lies within their own (ADR-0023). */
  actorPermissions: readonly string[],
): Promise<AdminStaffMemberDto> {
  if (!STAFF_ID.test(targetId)) throw Errors.notFound('Staff member not found.');
  const { db } = ctx;
  return db.tx(async () => {
    await db.run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ADMIN_LOCK);
    const target = await db.one<Row>(`SELECT ${COLUMNS} FROM staff_users WHERE id = ? FOR UPDATE`, targetId);
    if (!target) throw Errors.notFound('Staff member not found.');
    if (!isSubset(staffPermissions(target), actorPermissions)) throw outranked();
    if (disabled) {
      if (target.id === actor.id) throw new AppError('conflict', 'You cannot disable your own account.', 409);
      if (target.role === 'admin' && !target.disabled_at) {
        const others = (await db.one<{ n: number }>(
          "SELECT COUNT(*) AS n FROM staff_users WHERE role = 'admin' AND disabled_at IS NULL AND id != ?",
          target.id,
        ))!.n;
        if (Number(others) === 0) throw new AppError('conflict', 'This is the last active admin: the console must always keep one.', 409);
      }
    }
    if (disabled === !!target.disabled_at) return toDto(target, await signInResetOf(ctx, target.id)); // already in that state: nothing to do, nothing to audit
    const at = disabled ? new Date().toISOString() : null;
    await db.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', at, target.id);
    if (disabled) await sessions.revokeAllForStaff(target.id);
    await ctx.audit.record(
      disabled ? 'admin.staff.disabled' : 'admin.staff.enabled',
      { ip: actor.ip, userAgent: actor.userAgent },
      { staffId: actor.id, targetStaffId: target.id },
    );
    return toDto({ ...target, disabled_at: at }, await signInResetOf(ctx, target.id));
  });
}

/**
 * Validates a set of permissions to GIVE (an invitation, or a member's new access): closed under what each permission needs, never more than the person
 * giving it holds, and EVERYTHING only with the typed word. Returns the closed set. Cheap checks only: no code is spent on a refused request.
 */
export function checkGrant(
  requested: readonly string[],
  giverPermissions: readonly string[],
  confirmFullAccess: string | undefined,
): ReturnType<typeof closePermissions> {
  const perms = closePermissions(requested);
  if (perms.length === 0) throw Errors.validation('Choose at least one permission.', { permissions: 'Choose at least one permission' });
  if (!isSubset(perms, giverPermissions))
    throw new AppError('forbidden', 'You can only give access you have yourself.', 403, { permissions: 'Includes access you do not have' });
  if (isFullAccess(perms) && confirmFullAccess?.trim() !== FULL_ACCESS_CONFIRMATION)
    throw Errors.validation(`Type ${FULL_ACCESS_CONFIRMATION} to give full access.`, {
      confirmFullAccess: `Type ${FULL_ACCESS_CONFIRMATION}`,
    });
  return perms;
}

/**
 * Changes what a member may do. Rules: not your own access; only members whose access lies within yours; never more than you hold; everything only
 * with the typed word; a fresh single-use authenticator code (spent in the same transaction as the change); the console always keeps one full-access
 * member. It applies at once (the permissions are read from the database on every request) and is audited with the names before and after.
 */
export async function setStaffPermissions(
  ctx: Ctx,
  a: StaffAuth,
  actor: { ip: string | null; userAgent: string | null },
  targetId: string,
  body: StaffPermissionsUpdate,
): Promise<AdminStaffMemberDto> {
  if (!STAFF_ID.test(targetId)) throw Errors.notFound('Staff member not found.');
  const { db } = ctx;
  const mine = staffPermissions(a.staff);
  const next = checkGrant(body.permissions, mine, body.confirmFullAccess);
  if (targetId === a.staff.id) throw new AppError('conflict', 'You cannot change your own access.', 409);
  const target = await db.one<Row>(`SELECT ${COLUMNS} FROM staff_users WHERE id = ?`, targetId);
  if (!target) throw Errors.notFound('Staff member not found.');
  if (!isSubset(staffPermissions(target), mine)) throw outranked();

  const step = await requireStaffCode(ctx, a.staff, body.totpCode, () =>
    ctx.audit.record('admin.staff.code_failed', actor, { staffId: a.staff.id, action: 'permissions' }),
  );
  const result = await db.tx(async () => {
    await db.run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ADMIN_LOCK);
    if (!(await claimStaffStep(ctx, a.staff.id, step))) throw wrongStaffCode(); // spent by a parallel request: only one wins
    const row = await db.one<Row>(`SELECT ${COLUMNS} FROM staff_users WHERE id = ? FOR UPDATE`, targetId);
    if (!row) throw Errors.notFound('Staff member not found.');
    const before = staffPermissions(row);
    // Re-read under the lock: the member's own access may have changed since the request started, and so may the target's.
    const mineNow = await liveStaffPermissions(db, a.staff.id);
    if (!mineNow.includes('staff:manage') || !isSubset(next, mineNow))
      throw new AppError('forbidden', 'Your access does not include this.', 403);
    if (!isSubset(before, mineNow)) throw outranked();
    const role = roleFor(next);
    if (row.role === 'admin' && role !== 'admin' && !row.disabled_at) {
      const others = (await db.one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM staff_users WHERE role = 'admin' AND disabled_at IS NULL AND id != ?",
        row.id,
      ))!.n;
      if (Number(others) === 0)
        throw new AppError('conflict', 'This is the last full-access member: the console must always keep one.', 409);
    }
    await db.run('UPDATE staff_users SET permissions = ?, role = ? WHERE id = ?', JSON.stringify(next), role, row.id);
    await ctx.audit.record('admin.staff.permissions_changed', actor, {
      staffId: a.staff.id,
      targetStaffId: row.id,
      before,
      after: next,
      role,
    });
    return toDto({ ...row, permissions: JSON.stringify(next), role }, await signInResetOf(ctx, row.id));
  });
  await clearStaffCodeFailures(ctx, a.staff);
  return result;
}
