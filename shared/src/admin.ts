import { z } from 'zod';
import { IsoDate, paginated } from './common.js';
import { BusinessTypeSchema, KycStatusSchema, ModeSchema, PaymentStatusSchema, DocumentTypeSchema } from './enums.js';
import { BankAccountStatusSchema } from './kyc.js';
import { CurrencySchema, PaymentSchema } from './payments.js';
import { emailSchema, passwordSchema, totpCodeSchema } from './validators.js';

/**
 * Contract of the staff console (`/admin` in the web app, `/api/admin/*` in the API). ADR-0014.
 *
 * Staff are NOT merchants: their own table, their own session cookie and CSRF secret, a mandatory authenticator (TOTP) at every sign-in and a
 * fresh code for every decision (step-up). Merchant sessions never work here and staff sessions never work on the merchant API.
 * Every state-changing call is audited with the staff id; reading sensitive data (verification details, documents) is audited too.
 */

// ── roles & permissions ─────────────────────────────────────────────────────
export const STAFF_ROLES = ['support', 'reviewer', 'admin'] as const;
export const StaffRoleSchema = z.enum(STAFF_ROLES);
export type StaffRole = z.infer<typeof StaffRoleSchema>;

export const STAFF_PERMISSIONS = [
  'merchants:read',
  'payments:read',
  'payout_accounts:read',
  'kyc:review', // see the application (details, documents) and decide it
  'payout_accounts:review', // approve / reject payout accounts
  'audit:read',
  'staff:manage',
] as const;
export const StaffPermissionSchema = z.enum(STAFF_PERMISSIONS);
export type StaffPermission = z.infer<typeof StaffPermissionSchema>;

/** Single source of truth for "who may do what". The server enforces it; the web app only uses it to hide what would be refused. */
export const ROLE_PERMISSIONS: Record<StaffRole, readonly StaffPermission[]> = {
  support: ['merchants:read', 'payments:read', 'payout_accounts:read'],
  reviewer: ['merchants:read', 'payments:read', 'payout_accounts:read', 'kyc:review', 'payout_accounts:review'],
  admin: [...STAFF_PERMISSIONS],
};
export const hasPermission = (role: StaffRole, p: StaffPermission): boolean => ROLE_PERMISSIONS[role].includes(p);

// ── sign-in ─────────────────────────────────────────────────────────────────
/** Step 1. There is no session yet: a correct password only yields a challenge for the authenticator code. */
export const StaffLoginRequestSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict();
export type StaffLoginRequest = z.infer<typeof StaffLoginRequestSchema>;
export const StaffLoginResponseSchema = z.object({
  status: z.literal('mfa_required'),
  challengeId: z.string(),
  expiresAt: IsoDate,
});
export type StaffLoginResponse = z.infer<typeof StaffLoginResponseSchema>;

/** Step 2. 6-digit authenticator code only (no backup codes: a lost device is reset by another admin or with the CLI). */
export const StaffMfaRequestSchema = z.object({ challengeId: z.string().min(20).max(120), code: totpCodeSchema }).strict();
export type StaffMfaRequest = z.infer<typeof StaffMfaRequestSchema>;

/** Step-up: confirms the authenticator code again; unlocks decisions for STAFF_STEP_UP_MINUTES. */
export const STAFF_STEP_UP_MINUTES = 5;
export const StaffReauthRequestSchema = z.object({ code: totpCodeSchema }).strict();
export type StaffReauthRequest = z.infer<typeof StaffReauthRequestSchema>;

/** First sign-in with a temporary password (and any later change): current password + new password + a fresh authenticator code. */
export const StaffPasswordChangeSchema = z
  .object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema, code: totpCodeSchema })
  .strict()
  .refine((v) => v.currentPassword !== v.newPassword, { path: ['newPassword'], message: 'Choose a password you have not used here' });
export type StaffPasswordChange = z.infer<typeof StaffPasswordChangeSchema>;

export const StaffSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: StaffRoleSchema,
});
export type StaffDto = z.infer<typeof StaffSchema>;

export const StaffSessionSchema = z.object({
  staff: StaffSchema,
  permissions: z.array(StaffPermissionSchema),
  /** While true every call except session / logout / password change answers 403 `password_change_required`. */
  mustChangePassword: z.boolean(),
  /** Decisions are allowed until this instant (step-up); null = a fresh code is needed first. */
  stepUpUntil: IsoDate.nullable(),
  /** Send as `x-csrf-token` on every POST. Separate from (and useless on) the merchant API. */
  csrfToken: z.string(),
  expiresAt: IsoDate,
});
export type StaffSessionDto = z.infer<typeof StaffSessionSchema>;

// ── shared pieces ───────────────────────────────────────────────────────────
const cursor = z.string().max(200).optional();
const limit = (def = 25) => z.coerce.number().int().min(1).max(100).default(def);
/** Free text search (an id, an e-mail address or a name). Bounded and free of control characters. */
const searchText = z
  .string()
  .trim()
  .min(1)
  .max(80)
  // eslint-disable-next-line no-control-regex
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'Invalid characters');

/** The person who owns a merchant account (its first user). */
export const AdminOwnerSchema = z.object({
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  emailVerified: z.boolean(),
  mfaEnabled: z.boolean(),
  lastLoginAt: IsoDate.nullable(),
  createdAt: IsoDate,
});
export type AdminOwnerDto = z.infer<typeof AdminOwnerSchema>;

/** A payout account as staff see it: holder and the MASKED label only. The full bank details are never sent to the browser. */
export const AdminPayoutAccountSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  currency: CurrencySchema,
  holder: z.string(),
  label: z.string(),
  status: BankAccountStatusSchema,
  createdAt: IsoDate,
  reviewedAt: IsoDate.nullable(),
  /** Staff name, or 'Identity review' (covered by the business verification), or 'System'. */
  reviewedBy: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  owner: z.object({ name: z.string(), email: z.string() }),
  /** The merchant's identity verification status: a payout account can only be approved once this is `approved`. */
  kycStatus: KycStatusSchema,
});
export type AdminPayoutAccountDto = z.infer<typeof AdminPayoutAccountSchema>;

// ── overview ────────────────────────────────────────────────────────────────
export const AdminOverviewSchema = z.object({
  merchants: z.object({ total: z.number().int(), verified: z.number().int(), newLast7Days: z.number().int() }),
  queues: z.object({ verificationsPending: z.number().int(), payoutAccountsInReview: z.number().int() }),
  /** LIVE succeeded payments of the last 30 days, per currency (minor units). */
  volume30d: z.array(z.object({ currency: CurrencySchema, payments: z.number().int(), amount: z.number().int(), fees: z.number().int() })),
});
export type AdminOverviewDto = z.infer<typeof AdminOverviewSchema>;

// ── merchants ───────────────────────────────────────────────────────────────
export const AdminListMerchantsQuerySchema = z
  .object({ q: searchText.optional(), kycStatus: KycStatusSchema.optional(), limit: limit(), cursor })
  .strict();
export type AdminListMerchantsQuery = z.infer<typeof AdminListMerchantsQuerySchema>;

export const AdminMerchantSchema = z.object({
  accountId: z.string(),
  createdAt: IsoDate,
  kycStatus: KycStatusSchema,
  businessType: BusinessTypeSchema.nullable(),
  country: z.string().nullable(),
  owner: AdminOwnerSchema,
});
export type AdminMerchantDto = z.infer<typeof AdminMerchantSchema>;
export const AdminMerchantPageSchema = paginated(AdminMerchantSchema);

export const AdminMerchantDetailSchema = AdminMerchantSchema.extend({
  kycSubmittedAt: IsoDate.nullable(),
  kycReviewedAt: IsoDate.nullable(),
  kycRejectionReason: z.string().nullable(),
  users: z.array(AdminOwnerSchema),
  payoutAccounts: z.array(AdminPayoutAccountSchema),
  /** LIVE figures (minor units), per currency. `balance` = what the ledger holds for the merchant (available + pending). */
  live: z.array(
    z.object({
      currency: CurrencySchema,
      payments: z.number().int(),
      volume: z.number().int(),
      fees: z.number().int(),
      balance: z.number().int(),
    }),
  ),
  recentPayments: z.array(PaymentSchema),
  /** The merchant's latest security-relevant events (type, time, IP): never secrets. */
  recentActivity: z.array(z.object({ id: z.number().int(), type: z.string(), ts: IsoDate, ip: z.string().nullable() })),
});
export type AdminMerchantDetailDto = z.infer<typeof AdminMerchantDetailSchema>;

// ── payments (sales across all merchants) ───────────────────────────────────
export const AdminListPaymentsQuerySchema = z
  .object({
    mode: ModeSchema.default('live'),
    status: PaymentStatusSchema.optional(),
    currency: CurrencySchema.optional(),
    /** A payment id, a customer e-mail address or a merchant account id / owner e-mail. */
    q: searchText.optional(),
    accountId: z.string().min(1).max(60).optional(),
    createdFrom: z
      .string()
      .datetime({ offset: true })
      .transform((s) => new Date(s).toISOString())
      .optional(),
    createdTo: z
      .string()
      .datetime({ offset: true })
      .transform((s) => new Date(s).toISOString())
      .optional(),
    limit: limit(),
    cursor,
  })
  .strict();
export type AdminListPaymentsQuery = z.infer<typeof AdminListPaymentsQuerySchema>;
export const AdminPaymentSchema = PaymentSchema.extend({
  accountId: z.string(),
  merchantEmail: z.string().nullable(),
});
export type AdminPaymentDto = z.infer<typeof AdminPaymentSchema>;
export const AdminPaymentPageSchema = paginated(AdminPaymentSchema);

// ── verifications (identity review) ─────────────────────────────────────────
/** Default `pending_review`: the queue, oldest first. Other statuses are the history, newest first. */
export const AdminListVerificationsQuerySchema = z
  .object({ status: KycStatusSchema.default('pending_review'), q: searchText.optional(), limit: limit(), cursor })
  .strict();
export type AdminListVerificationsQuery = z.infer<typeof AdminListVerificationsQuerySchema>;

export const AdminVerificationItemSchema = z.object({
  accountId: z.string(),
  status: KycStatusSchema,
  businessType: BusinessTypeSchema.nullable(),
  country: z.string().nullable(),
  submittedAt: IsoDate.nullable(),
  reviewedAt: IsoDate.nullable(),
  owner: z.object({ name: z.string(), email: z.string() }),
});
export type AdminVerificationItemDto = z.infer<typeof AdminVerificationItemSchema>;
export const AdminVerificationPageSchema = paginated(AdminVerificationItemSchema);

export const AdminVerificationDocumentSchema = z.object({
  id: z.string(),
  type: DocumentTypeSchema,
  originalName: z.string(),
  mime: z.string(),
  sizeBytes: z.number().int(),
  uploadedAt: IsoDate,
});
export type AdminVerificationDocumentDto = z.infer<typeof AdminVerificationDocumentSchema>;

export const AdminVerificationDetailSchema = AdminVerificationItemSchema.extend({
  rejectionReason: z.string().nullable(),
  /** The decrypted application, shown to reviewers only; every view is audited. Keys follow KycDetailsRequest. */
  details: z.record(z.string()).nullable(),
  documents: z.array(AdminVerificationDocumentSchema),
  payoutAccounts: z.array(AdminPayoutAccountSchema),
  ownerDetail: AdminOwnerSchema,
});
export type AdminVerificationDetailDto = z.infer<typeof AdminVerificationDetailSchema>;

/** The reason is shown to the merchant: no internal notes. */
export const AdminRejectSchema = z.object({ reason: z.string().trim().min(1, 'Give the merchant a reason').max(300) }).strict();
export type AdminRejectRequest = z.infer<typeof AdminRejectSchema>;

// ── payout accounts ─────────────────────────────────────────────────────────
export const AdminListPayoutAccountsQuerySchema = z
  .object({
    status: BankAccountStatusSchema.default('in_review'),
    currency: CurrencySchema.optional(),
    q: searchText.optional(),
    limit: limit(),
    cursor,
  })
  .strict();
export type AdminListPayoutAccountsQuery = z.infer<typeof AdminListPayoutAccountsQuerySchema>;
export const AdminPayoutAccountPageSchema = paginated(AdminPayoutAccountSchema);

// ── audit trail (admin only) ────────────────────────────────────────────────
export const AdminListAuditQuerySchema = z
  .object({
    /** Exact event type, e.g. `admin.kyc.approved`; or a prefix ending in `.` ("admin.") for a family. */
    type: z
      .string()
      .trim()
      .regex(/^[a-z0-9_.]{1,60}$/)
      .optional(),
    accountId: z.string().min(1).max(60).optional(),
    limit: limit(50),
    cursor,
  })
  .strict();
export type AdminListAuditQuery = z.infer<typeof AdminListAuditQuerySchema>;
export const AdminAuditEventSchema = z.object({
  id: z.number().int(),
  ts: IsoDate,
  type: z.string(),
  accountId: z.string().nullable(),
  userId: z.string().nullable(),
  ip: z.string().nullable(),
  meta: z.record(z.unknown()).nullable(),
});
export type AdminAuditEventDto = z.infer<typeof AdminAuditEventSchema>;
export const AdminAuditPageSchema = paginated(AdminAuditEventSchema);

// ── staff (admin only) ──────────────────────────────────────────────────────
export const AdminStaffMemberSchema = StaffSchema.extend({
  disabledAt: IsoDate.nullable(),
  lastLoginAt: IsoDate.nullable(),
  createdAt: IsoDate,
});
export type AdminStaffMemberDto = z.infer<typeof AdminStaffMemberSchema>;
export const AdminStaffListSchema = z.object({ data: z.array(AdminStaffMemberSchema) });
