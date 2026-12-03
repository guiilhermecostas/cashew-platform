import { permissionsFor, type StaffPermission, type StaffRole } from '@cashew/shared';
import type { Db } from '../../db/client.js';

/**
 * What a staff member may do RIGHT NOW (ADR-0023). `staff_users.permissions` is the source of truth, read from the database on every request (the
 * session resolves the member's row each time), so a change of access or a disabled account applies at once and not at the next sign-in. `admin` means
 * every permission of the catalogue. A value that cannot be read grants nothing (fail closed).
 */
export function staffPermissions(member: { role: StaffRole; permissions: string }): StaffPermission[] {
  let stored: unknown = [];
  try {
    stored = JSON.parse(member.permissions);
  } catch {
    stored = [];
  }
  return permissionsFor(member.role, Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : []);
}

export const holdsPermission = (member: { role: StaffRole; permissions: string }, p: StaffPermission): boolean =>
  staffPermissions(member).includes(p);

/**
 * The member's permissions as they are in the database at this very moment (none when the account is disabled). The checks that decide an action are made
 * once from the request's own copy, and again with this INSIDE the transaction that carries the action out: a member whose access was removed while their
 * request was in flight cannot finish it.
 */
export async function liveStaffPermissions(db: Db, staffId: string): Promise<StaffPermission[]> {
  const r = await db.one<{ role: StaffRole; permissions: string; disabled_at: string | null; reset_pending_at: string | null }>(
    'SELECT role, permissions, disabled_at, reset_pending_at FROM staff_users WHERE id = ?',
    staffId,
  );
  return r && !r.disabled_at && !r.reset_pending_at ? staffPermissions(r) : [];
}
