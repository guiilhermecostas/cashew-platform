import type { AdminStaffMemberDto, StaffRole } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors } from '../../lib/errors.js';
import type { StaffSessionService } from './session.js';
import { STAFF_ID } from './query.js';

interface Row {
  id: string;
  email: string;
  name: string;
  role: StaffRole;
  disabled_at: string | null;
  last_login_at: string | null;
  created_at: string;
}
const COLUMNS = 'id, email, name, role, disabled_at, last_login_at, created_at';
const toDto = (r: Row): AdminStaffMemberDto => ({
  id: r.id,
  email: r.email,
  name: r.name,
  role: r.role,
  disabledAt: r.disabled_at,
  lastLoginAt: r.last_login_at,
  createdAt: r.created_at,
});

/** Never selects the password hash, the authenticator secret or anything else secret. */
export async function listStaff(ctx: Ctx): Promise<AdminStaffMemberDto[]> {
  return (await ctx.db.all<Row>(`SELECT ${COLUMNS} FROM staff_users ORDER BY created_at, id`)).map(toDto);
}

/** Two admins disabling each other at the same moment must not leave the console without an admin: the check runs under this lock. */
const ADMIN_LOCK = 'cashew.staff.admins';

export async function setStaffDisabled(
  ctx: Ctx,
  sessions: StaffSessionService,
  actor: { id: string; ip: string | null; userAgent: string | null },
  targetId: string,
  disabled: boolean,
): Promise<AdminStaffMemberDto> {
  if (!STAFF_ID.test(targetId)) throw Errors.notFound('Staff member not found.');
  const { db } = ctx;
  return db.tx(async () => {
    await db.run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ADMIN_LOCK);
    const target = await db.one<Row>(`SELECT ${COLUMNS} FROM staff_users WHERE id = ? FOR UPDATE`, targetId);
    if (!target) throw Errors.notFound('Staff member not found.');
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
    if (disabled === !!target.disabled_at) return toDto(target); // already in that state: nothing to do, nothing to audit
    const at = disabled ? new Date().toISOString() : null;
    await db.run('UPDATE staff_users SET disabled_at = ? WHERE id = ?', at, target.id);
    if (disabled) await sessions.revokeAllForStaff(target.id);
    await ctx.audit.record(
      disabled ? 'admin.staff.disabled' : 'admin.staff.enabled',
      { ip: actor.ip, userAgent: actor.userAgent },
      { staffId: actor.id, targetStaffId: target.id },
    );
    return toDto({ ...target, disabled_at: at });
  });
}
