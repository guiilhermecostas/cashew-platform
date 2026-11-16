import { z } from 'zod';
import { IsoDate } from './common.js';
import { phoneSchema } from './phone-schema.js';
import { InviteTokenSchema } from './staff-access.js';
import { TEAM_PERMISSIONS, TeamPermissionSchema, TeamRoleSchema } from './team-roles.js';
import { emailSchema, nameSchema, passwordSchema, totpCodeSchema } from './validators.js';

/** The calls that manage a merchant account's team and the invitation flow (ADR-0026). The catalogue itself is in team-access.ts. */

// ── schemas of the management calls ─────────────────────────────────────────
export const TeamPermissionsInputSchema = z
  .array(TeamPermissionSchema)
  .min(1, 'Choose at least one permission')
  .max(TEAM_PERMISSIONS.length)
  .refine((v) => new Set(v).size === v.length, 'List each permission once');

/** The invitee and what they may do. Selecting every permission is full access and needs the typed word. */
export const TeamInviteCreateSchema = z
  .object({
    email: emailSchema,
    permissions: TeamPermissionsInputSchema,
    totpCode: totpCodeSchema,
    confirmFullAccess: z.string().max(40).optional(),
  })
  .strict();
export type TeamInviteCreate = z.infer<typeof TeamInviteCreateSchema>;

export const TeamPermissionsUpdateSchema = z
  .object({ permissions: TeamPermissionsInputSchema, totpCode: totpCodeSchema, confirmFullAccess: z.string().max(40).optional() })
  .strict();
export type TeamPermissionsUpdate = z.infer<typeof TeamPermissionsUpdateSchema>;

export const TeamRemoveSchema = z.object({ totpCode: totpCodeSchema }).strict();
export type TeamRemove = z.infer<typeof TeamRemoveSchema>;

// ── what the management calls return ────────────────────────────────────────
export const TeamMemberSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: TeamRoleSchema,
  label: z.string(),
  permissions: z.array(TeamPermissionSchema),
  /** True for the person asking: they cannot change or remove themselves. */
  you: z.boolean(),
  mfaEnabled: z.boolean(),
  joinedAt: IsoDate,
  lastLoginAt: IsoDate.nullable(),
});
export type TeamMemberDto = z.infer<typeof TeamMemberSchema>;

export const TEAM_INVITE_STATUSES = ['pending', 'accepted', 'expired', 'revoked'] as const;
export const TeamInviteStatusSchema = z.enum(TEAM_INVITE_STATUSES);
export type TeamInviteStatus = z.infer<typeof TeamInviteStatusSchema>;

export const TeamInviteSchema = z.object({
  id: z.string(),
  email: z.string(),
  permissions: z.array(TeamPermissionSchema),
  role: TeamRoleSchema,
  label: z.string(),
  status: TeamInviteStatusSchema,
  invitedBy: z.string(),
  createdAt: IsoDate,
  lastSentAt: IsoDate,
  sendCount: z.number().int(),
  expiresAt: IsoDate,
  acceptedAt: IsoDate.nullable(),
});
export type TeamInviteDto = z.infer<typeof TeamInviteSchema>;
/** `emailSent` false = the invitation exists but the mail could not be sent: say so, then resend. The link itself is never returned. */
export const TeamInviteSentSchema = TeamInviteSchema.extend({ emailSent: z.boolean() });
export type TeamInviteSentDto = z.infer<typeof TeamInviteSentSchema>;

export const TeamOverviewSchema = z.object({
  members: z.array(TeamMemberSchema),
  invites: z.array(TeamInviteSchema),
  limits: z.object({ maxMembers: z.number().int(), maxPendingInvites: z.number().int() }),
});
export type TeamOverviewDto = z.infer<typeof TeamOverviewSchema>;

// ── the invitee's side (no session) ─────────────────────────────────────────
export const TeamInviteStartRequestSchema = z.object({ token: InviteTokenSchema }).strict();
export const TeamInviteStartResponseSchema = z.object({
  email: z.string(),
  invitedBy: z.string(),
  label: z.string(),
  permissions: z.array(TeamPermissionSchema),
  expiresAt: IsoDate,
  /** The authenticator enrolment of THIS invitation: shown to the invitee only, stable until the invitation is accepted. */
  enrolment: z.object({ secret: z.string(), otpauthUri: z.string(), qr: z.string() }),
});
export type TeamInviteStartResponse = z.infer<typeof TeamInviteStartResponseSchema>;

export const TeamInviteAcceptRequestSchema = z
  .object({
    token: InviteTokenSchema,
    firstName: nameSchema,
    lastName: nameSchema,
    phone: phoneSchema,
    password: passwordSchema,
    code: totpCodeSchema,
    acceptTerms: z.literal(true, { errorMap: () => ({ message: 'You must accept the terms to continue' }) }),
  })
  .strict();
export type TeamInviteAcceptRequest = z.infer<typeof TeamInviteAcceptRequestSchema>;
export const TeamInviteAcceptResponseSchema = z.object({ ok: z.literal(true), email: z.string() });
