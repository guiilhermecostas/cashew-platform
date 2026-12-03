import { z } from 'zod';
import { IsoDate } from './common.js';
import {
  AdminStaffMemberSchema,
  ROLE_PERMISSIONS,
  STAFF_PERMISSIONS,
  StaffPermissionSchema,
  type StaffPermission,
  type StaffRole,
} from './admin.js';
import { emailSchema, nameSchema, passwordSchema, totpCodeSchema } from './validators.js';

/**
 * Who may do what in the staff console, as DATA (ADR-0023). The permission list of a member lives in the database; this file is the single catalogue
 * the server, the web app and the documentation share: the areas, a plain description of every permission, which permissions imply which (so nobody
 * ends up with a button and no page), the presets, how a set of permissions is labelled, and the schemas of the invitation flow.
 */

// ── the catalogue ───────────────────────────────────────────────────────────
export const PERMISSION_AREAS = [
  { id: 'merchants', label: 'Merchants', description: 'Merchant accounts and their status.' },
  { id: 'payments', label: 'Payments', description: 'Payments across all merchants.' },
  { id: 'verifications', label: 'Verifications', description: 'Identity reviews of new merchants.' },
  { id: 'wallets', label: 'Payout wallets', description: 'The wallets merchants withdraw to.' },
  { id: 'withdrawals', label: 'Withdrawals', description: 'Withdrawal requests and what they cost.' },
  { id: 'fees', label: 'Fees', description: 'What merchants are charged on payments.' },
  { id: 'acquirer', label: 'Acquirer', description: 'The payment providers’ keys.' },
  { id: 'engagement', label: 'Notifications and marketing', description: 'Messages to merchants.' },
  { id: 'chargebacks', label: 'Chargebacks', description: 'Disputes opened by cardholders and the merchants’ answers.' },
  { id: 'reserves', label: 'Reserves', description: 'The share of each sale held back from a merchant.' },
  { id: 'audit', label: 'Audit log', description: 'The record of everything done in the console.' },
  { id: 'team', label: 'Team', description: 'Who has access to this console.' },
] as const;
export type PermissionArea = (typeof PERMISSION_AREAS)[number]['id'];

export interface PermissionMeta {
  area: PermissionArea;
  /** Short, in the imperative: what the person can do. */
  label: string;
  description: string;
  /** Needed for this permission to be usable: granting this grants those too. */
  implies: readonly StaffPermission[];
}

export const PERMISSION_META: Record<StaffPermission, PermissionMeta> = {
  'merchants:read': {
    area: 'merchants',
    label: 'View merchants',
    description: 'See merchant accounts, their owners, balances, payments and activity.',
    implies: [],
  },
  'merchants:block': {
    area: 'merchants',
    label: 'Block and unblock merchants',
    description: 'Stop a merchant from withdrawing and from using the payments API, and lift it again.',
    implies: ['merchants:read'],
  },
  'merchants:reset_password': {
    area: 'merchants',
    label: 'Send password resets',
    description: 'E-mail a merchant’s user a link to choose a new password. The link goes to the address on file; you never see it.',
    implies: ['merchants:read'],
  },
  'payments:read': { area: 'payments', label: 'View payments', description: 'See every payment of every merchant.', implies: [] },
  'kyc:review': {
    area: 'verifications',
    label: 'Review verifications',
    description: 'Open identity applications and their documents, then approve or reject them.',
    implies: ['merchants:read'],
  },
  'payout_accounts:read': {
    area: 'wallets',
    label: 'View payout wallets',
    description: 'See the wallets merchants asked to be paid to.',
    implies: [],
  },
  'payout_accounts:review': {
    area: 'wallets',
    label: 'Approve payout wallets',
    description: 'Approve or reject a merchant’s payout wallet.',
    implies: ['payout_accounts:read', 'merchants:read'],
  },
  'payouts:read': {
    area: 'withdrawals',
    label: 'View withdrawals',
    description: 'See the withdrawal queue and each withdrawal.',
    implies: [],
  },
  'payouts:process': {
    area: 'withdrawals',
    label: 'Process withdrawals',
    description: 'Start, complete or fail a withdrawal, and see the wallet address to send the funds to.',
    implies: ['payouts:read'],
  },
  'payout_settings:manage': {
    area: 'withdrawals',
    label: 'Change withdrawal settings',
    description: 'Set the withdrawal fee, the minimum, the limits, the EUR to USD rate and a merchant’s own terms.',
    implies: ['payouts:read'],
  },
  'pix_out:manage': {
    area: 'withdrawals',
    label: 'Manage PIX OUT',
    description: 'Allow or stop PIX OUT for a merchant, set its Pix terms and approve a large Pix withdrawal.',
    implies: ['payouts:read'],
  },
  'fees:read': { area: 'fees', label: 'View fees', description: 'See the platform’s fees and each merchant’s pricing.', implies: [] },
  'fees:manage': {
    area: 'fees',
    label: 'Change fees',
    description: 'Add, change or remove fee rules for the platform or a merchant.',
    implies: ['fees:read'],
  },
  'acquirer:read': {
    area: 'acquirer',
    label: 'View provider keys',
    description: 'See which payment-provider keys are configured (always masked).',
    implies: [],
  },
  'acquirer:manage': {
    area: 'acquirer',
    label: 'Change provider keys',
    description: 'Add, replace or remove the payment-provider keys. Always asks for an authenticator code.',
    implies: ['acquirer:read'],
  },
  'notifications:manage': {
    area: 'engagement',
    label: 'Send notifications',
    description: 'Write and send in-app notifications to merchants.',
    implies: [],
  },
  'marketing:manage': {
    area: 'engagement',
    label: 'Run e-mail campaigns',
    description: 'Write and send e-mail campaigns, and set their sending limits.',
    implies: [],
  },
  'chargebacks:read': {
    area: 'chargebacks',
    label: 'View chargebacks',
    description:
      'See every chargeback, who it belongs to, the merchant’s answer and the signals around it (the customer’s history, the merchant’s rate).',
    implies: ['merchants:read', 'payments:read'],
  },
  'chargebacks:manage': {
    area: 'chargebacks',
    label: 'Manage chargebacks',
    description:
      'Register a chargeback, record the provider’s decision (it returns or keeps the money) and write internal notes. Always asks for an authenticator code.',
    implies: ['chargebacks:read'],
  },
  'reserves:read': {
    area: 'reserves',
    label: 'View reserves',
    description: 'See every merchant’s reserve: which sale it was held from, when, how much is still held, and the terms of each merchant.',
    implies: ['merchants:read', 'payments:read'],
  },
  'reserves:manage': {
    area: 'reserves',
    label: 'Manage reserves',
    description:
      'Set a merchant’s reserve terms, release held money by hand and lock a reserve permanently. Releasing and locking always ask for an authenticator code.',
    implies: ['reserves:read'],
  },
  'audit:read': { area: 'audit', label: 'Read the audit log', description: 'See who did what, and when, in the console.', implies: [] },
  'staff:manage': {
    area: 'team',
    label: 'Manage the team',
    description: 'Invite members, change their access and disable accounts. Only ever within the access they have themselves.',
    implies: [],
  },
};

/** Catalogue order (the order of STAFF_PERMISSIONS), without duplicates. */
const ordered = (set: ReadonlySet<StaffPermission>): StaffPermission[] => STAFF_PERMISSIONS.filter((p) => set.has(p));

/** The permissions plus everything they imply (transitively): the set a member really holds. Unknown values are dropped. */
export function closePermissions(perms: Iterable<string>): StaffPermission[] {
  const out = new Set<StaffPermission>();
  const add = (p: StaffPermission) => {
    if (out.has(p)) return;
    out.add(p);
    for (const q of PERMISSION_META[p].implies) add(q);
  };
  for (const p of perms) if ((STAFF_PERMISSIONS as readonly string[]).includes(p)) add(p as StaffPermission);
  return ordered(out);
}

/** True when every permission of `a` is in `b`. */
export const isSubset = (a: Iterable<string>, b: Iterable<string>): boolean => {
  const set = new Set(b);
  for (const p of a) if (!set.has(p)) return false;
  return true;
};

/** Every permission of the catalogue: full access. */
export const isFullAccess = (perms: Iterable<string>): boolean => isSubset(STAFF_PERMISSIONS, perms);

/** Ticking or unticking one permission in a picker: ticking adds what it needs; unticking also removes what needs it. Always returns a closed set. */
export function togglePermission(selected: readonly StaffPermission[], p: StaffPermission, on: boolean): StaffPermission[] {
  if (on) return closePermissions([...selected, p]);
  const remaining = new Set(selected);
  remaining.delete(p);
  // Remove anything that implied it, repeatedly (a chain: payouts:process → payouts:read).
  let changed = true;
  while (changed) {
    changed = false;
    for (const q of [...remaining]) {
      if (!PERMISSION_META[q].implies.some((r) => !remaining.has(r))) continue;
      remaining.delete(q);
      changed = true;
    }
  }
  return closePermissions(remaining);
}

/** The permissions in `selected` that would be removed together with `p` (what unticking it takes away). */
export const dependentsOf = (selected: readonly StaffPermission[], p: StaffPermission): StaffPermission[] =>
  selected.filter((q) => q !== p && !togglePermission(selected, p, false).includes(q));

// ── presets and the role label ──────────────────────────────────────────────
export interface AccessPreset {
  id: 'support' | 'reviewer' | 'finance' | 'marketing' | 'full';
  label: string;
  description: string;
  permissions: readonly StaffPermission[];
}
export const ACCESS_PRESETS: readonly AccessPreset[] = [
  {
    id: 'support',
    label: 'Support',
    description: 'Look things up; change nothing.',
    permissions: closePermissions(ROLE_PERMISSIONS.support),
  },
  {
    id: 'reviewer',
    label: 'Reviewer',
    description: 'Review verifications and wallets, process withdrawals, block merchants.',
    permissions: closePermissions(ROLE_PERMISSIONS.reviewer),
  },
  {
    id: 'finance',
    label: 'Finance',
    description: 'Payments, withdrawals and their settings.',
    permissions: closePermissions([
      'merchants:read',
      'payments:read',
      'payout_accounts:read',
      'payouts:process',
      'payout_settings:manage',
      'fees:read',
    ]),
  },
  {
    id: 'marketing',
    label: 'Marketing',
    description: 'Notifications and e-mail campaigns.',
    permissions: closePermissions(['merchants:read', 'notifications:manage', 'marketing:manage']),
  },
  { id: 'full', label: 'Full access', description: 'Everything an administrator can do.', permissions: [...STAFF_PERMISSIONS] },
];

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && isSubset(a, b);

/** The label of a set of permissions: `admin` for all of them, `support` / `reviewer` for exactly those presets, `custom` otherwise. */
export function roleFor(perms: Iterable<string>): StaffRole {
  const closed = closePermissions(perms);
  if (isFullAccess(closed)) return 'admin';
  if (sameSet(closed, closePermissions(ROLE_PERMISSIONS.support))) return 'support';
  if (sameSet(closed, closePermissions(ROLE_PERMISSIONS.reviewer))) return 'reviewer';
  return 'custom';
}

/**
 * What a member holds, from what is stored: `admin` means EVERY permission of the catalogue, today's and any added later (so a new permission never
 * leaves a full-access member short of it); every other role is exactly the stored list (closed, unknown values dropped).
 */
export function permissionsFor(role: StaffRole, stored: Iterable<string>): StaffPermission[] {
  return role === 'admin' ? [...STAFF_PERMISSIONS] : closePermissions(stored);
}

// ── limits ──────────────────────────────────────────────────────────────────
/** The word an administrator types to hand out EVERY permission. */
export const FULL_ACCESS_CONFIRMATION = 'FULL ACCESS';
export const INVITE_TTL_HOURS = 72;
export const MAX_PENDING_INVITES = 50;
/** Wrong authenticator codes at the acceptance step before the invitation is cancelled. */
export const INVITE_MAX_CODE_ATTEMPTS = 10;
/** E-mails sent for one invitation (the first one and the re-sends). */
export const INVITE_MAX_SENDS = 5;
export const INVITE_RESEND_COOLDOWN_SECONDS = 60;
/** Resetting a member's sign-in (ADR-0041). Shorter than an invitation: while it is open the member cannot sign in. */
export const RESET_TTL_HOURS = 24;
/** Wrong authenticator codes at the last step of a reset before its link is cancelled. */
export const RESET_MAX_CODE_ATTEMPTS = 10;
/** E-mails sent for one reset (the first one and the re-sends). */
export const RESET_MAX_SENDS = 5;
export const RESET_RESEND_COOLDOWN_SECONDS = 60;

// ── schemas ─────────────────────────────────────────────────────────────────
export const StaffPermissionsInputSchema = z
  .array(StaffPermissionSchema)
  .min(1, 'Choose at least one permission')
  .max(STAFF_PERMISSIONS.length)
  .refine((v) => new Set(v).size === v.length, 'List each permission once');

/** The invitee and what they may do. Selecting every permission is full access and needs the typed word. */
export const StaffInviteCreateSchema = z
  .object({
    email: emailSchema,
    permissions: StaffPermissionsInputSchema,
    totpCode: totpCodeSchema,
    confirmFullAccess: z.string().max(40).optional(),
  })
  .strict();
export type StaffInviteCreate = z.infer<typeof StaffInviteCreateSchema>;

export const StaffPermissionsUpdateSchema = z
  .object({ permissions: StaffPermissionsInputSchema, totpCode: totpCodeSchema, confirmFullAccess: z.string().max(40).optional() })
  .strict();
export type StaffPermissionsUpdate = z.infer<typeof StaffPermissionsUpdateSchema>;

export const STAFF_INVITE_STATUSES = ['pending', 'accepted', 'expired', 'revoked'] as const;
export const StaffInviteStatusSchema = z.enum(STAFF_INVITE_STATUSES);
export type StaffInviteStatus = z.infer<typeof StaffInviteStatusSchema>;

export const StaffInviteSchema = z.object({
  id: z.string(),
  email: z.string(),
  permissions: z.array(StaffPermissionSchema),
  role: z.enum(['support', 'reviewer', 'admin', 'custom']),
  status: StaffInviteStatusSchema,
  invitedBy: z.string(),
  createdAt: IsoDate,
  lastSentAt: IsoDate,
  sendCount: z.number().int(),
  expiresAt: IsoDate,
  acceptedAt: IsoDate.nullable(),
});
export type StaffInviteDto = z.infer<typeof StaffInviteSchema>;
export const StaffInviteListSchema = z.object({ data: z.array(StaffInviteSchema) });
/** `emailSent` false = the invitation exists but the mail could not be sent: say so, then resend. The link itself is never returned. */
export const StaffInviteSentSchema = StaffInviteSchema.extend({ emailSent: z.boolean() });
export type StaffInviteSentDto = z.infer<typeof StaffInviteSentSchema>;

/** The token of an invitation link: 256 random bits, base64url. It travels in the URL fragment and in request bodies, never in a query string. */
export const InviteTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'This invitation link is not valid');

export const InviteStartRequestSchema = z.object({ token: InviteTokenSchema }).strict();
export const InviteStartResponseSchema = z.object({
  email: z.string(),
  invitedBy: z.string(),
  role: z.enum(['support', 'reviewer', 'admin', 'custom']),
  permissions: z.array(StaffPermissionSchema),
  expiresAt: IsoDate,
  /** The authenticator enrolment of THIS invitation: shown to the invitee only, stable until the invitation is accepted. */
  enrolment: z.object({ secret: z.string(), otpauthUri: z.string(), qr: z.string() }),
});
export type InviteStartResponse = z.infer<typeof InviteStartResponseSchema>;

export const InviteAcceptRequestSchema = z
  .object({ token: InviteTokenSchema, name: nameSchema, password: passwordSchema, code: totpCodeSchema })
  .strict();
export type InviteAcceptRequest = z.infer<typeof InviteAcceptRequestSchema>;
export const InviteAcceptResponseSchema = z.object({ ok: z.literal(true), email: z.string() });

// ── resetting a member's sign-in (ADR-0041) ─────────────────────────────────
/** Starting a reset carries a fresh authenticator code of the person starting it: that code is the confirmation (as for an invitation). */
export const StaffResetStartSchema = z.object({ totpCode: totpCodeSchema }).strict();
export type StaffResetStart = z.infer<typeof StaffResetStartSchema>;
/** The member as the list shows them now, and whether the mail could be sent (false: say so, then send it again). The link itself is never returned. */
export const StaffResetSentSchema = z.object({ member: AdminStaffMemberSchema, emailSent: z.boolean() });
export type StaffResetSentDto = z.infer<typeof StaffResetSentSchema>;

export const ResetStartRequestSchema = z.object({ token: InviteTokenSchema }).strict();
export const ResetStartResponseSchema = z.object({
  email: z.string(),
  name: z.string(),
  expiresAt: IsoDate,
  /** The NEW authenticator enrolment of this reset: shown to the member only, stable until the reset ends. */
  enrolment: z.object({ secret: z.string(), otpauthUri: z.string(), qr: z.string() }),
});
export type ResetStartResponse = z.infer<typeof ResetStartResponseSchema>;
export const ResetCompleteRequestSchema = z.object({ token: InviteTokenSchema, password: passwordSchema, code: totpCodeSchema }).strict();
export type ResetCompleteRequest = z.infer<typeof ResetCompleteRequestSchema>;
export const ResetCompleteResponseSchema = z.object({ ok: z.literal(true), email: z.string() });
