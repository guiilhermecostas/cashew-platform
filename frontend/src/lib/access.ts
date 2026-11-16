import { useMemo } from 'react';
import { holdsPermission, type TeamPermission, type TeamRole } from '@cashew/shared';
import { useAuthedSession } from './session';

/** One permission, or a list of which at least ONE is enough (the same meaning as `{ any }` in the server's route table). */
export type Need = TeamPermission | readonly TeamPermission[];

/** Pure form of `can`: the permissions held (owner and full-access members hold all of them). */
export const allows = (access: { permissions: readonly TeamPermission[] }, need: Need): boolean =>
  holdsPermission(access.permissions, need);

export interface AccessValue {
  role: TeamRole;
  /** `Owner`, `Full access`, a preset's name or `Custom`. */
  label: string;
  permissions: readonly TeamPermission[];
  isOwner: boolean;
  /** True when the person holds the permission (or at least one of a list). The server decides in the end; this only shapes what is shown. */
  can: (need: Need) => boolean;
}

/**
 * What the signed-in person may do (ADR-0026). The interface follows it: pages and buttons they cannot use are not shown, so nobody meets a wall of
 * refusals. It is NOT the protection (the server checks every request against its own table, on every request): hiding is for people, not for security.
 */
export function useAccess(): AccessValue {
  const { access } = useAuthedSession();
  return useMemo(
    () => ({
      role: access.role,
      label: access.label,
      permissions: access.permissions,
      isOwner: access.role === 'owner',
      can: (need: Need) => allows(access, need),
    }),
    [access],
  );
}
