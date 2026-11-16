import { z } from 'zod';

/**
 * What the SESSION needs to say about a person's access (ADR-0026), kept apart from the catalogue (labels, descriptions, presets) so that the code every
 * page loads stays small: the catalogue is only needed by the Team screens and the server.
 */
export const TEAM_PERMISSIONS = [
  'payments:read',
  'payments:create',
  'payments:refund',
  'chargebacks:read',
  'chargebacks:respond',
  'balances:read',
  'payouts:request',
  'wallets:read',
  'wallets:manage',
  'reports:read',
  'api_keys:manage',
  'webhooks:read',
  'webhooks:manage',
  'verification:manage',
  'team:manage',
] as const;
export const TeamPermissionSchema = z.enum(TEAM_PERMISSIONS);
export type TeamPermission = z.infer<typeof TeamPermissionSchema>;

export const TEAM_ROLES = ['owner', 'admin', 'member'] as const;
export const TeamRoleSchema = z.enum(TEAM_ROLES);
export type TeamRole = z.infer<typeof TeamRoleSchema>;

export const AccessSchema = z.object({
  role: TeamRoleSchema,
  /** `Owner`, `Full access`, a preset's name or `Custom`. */
  label: z.string(),
  permissions: z.array(TeamPermissionSchema),
});
export type AccessDto = z.infer<typeof AccessSchema>;
