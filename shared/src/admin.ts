import { z } from 'zod';
import { MAX_CHARGE } from './checkout.js';
import { IsoDate, paginated } from './common.js';
import {
  BusinessTypeSchema,
  KycStatusSchema,
  ModeSchema,
  PaymentStatusSchema,
  DocumentTypeSchema,
  PayoutStatusSchema,
  PAYMENT_METHODS,
} from './enums.js';
import {
  FEE_LIMITS,
  FeeCurrencySchema,
  FeeInstallmentsSchema,
  FeeMethodSchema,
  FixedAmountSchema,
  PercentBpsSchema,
  feeRulePairingProblem,
} from './fees.js';
import { ADMIN_FACE_NONE, AdminFaceHoldSchema, AdminFaceSchema } from './face-verification.js';
import { DocumentRequirementStateSchema, DocumentSideSchema } from './kyc-countries.js';
import { PayoutAccountStatusSchema } from './payout-accounts.js';
import {
  BRL_RATE_MAX_PPM,
  BRL_RATE_MIN_PPM,
  FX_RATE_MAX_PPM,
  FX_RATE_MIN_PPM,
  PAUSE_MAX_HOURS,
  PAYOUT_FEE_MAX_USD,
  PAYOUT_LIMIT_BOUNDS,
  PAYOUT_MIN_MAX,
} from './payouts.js';
import { PayoutNetworkSchema } from './payout-networks.js';
import { PixKeyTypeSchema } from './pix-keys.js';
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
/**
 * A member's role is a LABEL derived from the permissions they hold (ADR-0023): `admin` = every permission (full access), `support` and `reviewer` =
 * exactly that preset, `custom` = anything else. The permissions themselves are the data (`staff_users.permissions`); see ./staff-access.ts.
 */
export const STAFF_ROLES = ['support', 'reviewer', 'admin', 'custom'] as const;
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
  'fees:read', // see the platform's default fees and each merchant's pricing
  'fees:manage', // change them (ADR-0015)
  'merchants:block', // block / unblock a merchant account (ADR-0016)
  'payouts:read', // see the withdrawal queue (ADR-0017)
  'payouts:process', // start, complete or fail a withdrawal; reveal the wallet address to send to
  'payout_settings:manage', // the platform's withdrawal fee, minimum and EUR→USD rate, and a merchant's own fee
  'acquirer:read', // see which payment-provider keys are configured (masked) (ADR-0019)
  'acquirer:manage', // add, replace or remove them: always with a fresh authenticator code
  'notifications:manage', // compose and send in-app notifications to merchants (ADR-0020)
  'marketing:manage', // e-mail campaigns and their sending limits (ADR-0021)
  'chargebacks:read', // see every merchant's chargebacks, their answers and the signals around them (ADR-0029)
  'chargebacks:manage', // register a chargeback, record the provider's decision (moves money), write internal notes
  'reserves:read', // see every merchant's rolling reserve: the sales it was held from, when, and what is still held (ADR-0030)
  'reserves:manage', // set a merchant's reserve terms, release held money by hand (a fresh authenticator code), lock a reserve permanently
  'merchants:reset_password', // e-mail a merchant's user a link to choose a new password, to the address on file (ADR-0035)
  'pix_out:manage', // allow or stop PIX OUT for a merchant, set its Pix terms, approve a large Pix withdrawal (ADR-0034): a fresh authenticator code, administrators only
] as const;
export const StaffPermissionSchema = z.enum(STAFF_PERMISSIONS);
export type StaffPermission = z.infer<typeof StaffPermissionSchema>;

/** Single source of truth for "who may do what". The server enforces it; the web app only uses it to hide what would be refused. */
export const ROLE_PERMISSIONS: Record<StaffRole, readonly StaffPermission[]> = {
  support: ['merchants:read', 'payments:read', 'payout_accounts:read', 'fees:read', 'payouts:read'],
  reviewer: [
    'merchants:read',
    'payments:read',
    'payout_accounts:read',
    'kyc:review',
    'payout_accounts:review',
    'fees:read',
    'merchants:block',
    'payouts:read',
    'payouts:process',
  ],
  admin: [...STAFF_PERMISSIONS],
  /** A custom member's permissions are stored per member: this table has nothing to say about them. */
  custom: [],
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
  /**
   * Read leniently: a permission this build does not know (the server is newer than the page that is open) is dropped instead of making the
   * whole session unreadable, which used to look like "signed out" to a tab that was opened before an update.
   */
  permissions: z
    .array(z.string())
    .transform((all) => all.filter((p): p is StaffPermission => (STAFF_PERMISSIONS as readonly string[]).includes(p))),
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

/** A payout account (USDT wallet) as staff see it: its name and the MASKED label only. The full address is never in a list: only the withdrawal desk can reveal it. */
export const AdminPayoutAccountSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  /** `wallet` (default) or `pix` (a Pix key, ADR-0034). A Pix key has no network; its masked label says what kind of key it is. */
  kind: z.enum(['wallet', 'pix']).optional(),
  network: PayoutNetworkSchema.nullable(),
  pixKeyType: PixKeyTypeSchema.nullable().optional(),
  /** The name the merchant gave the wallet. */
  name: z.string(),
  label: z.string(),
  status: PayoutAccountStatusSchema,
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
  merchants: z.object({ total: z.number().int(), verified: z.number().int(), newLast7Days: z.number().int(), blocked: z.number().int() }),
  queues: z.object({
    verificationsPending: z.number().int(),
    payoutAccountsInReview: z.number().int(),
    /** Live withdrawals waiting for staff: pending + in transit (ADR-0017). */
    withdrawalsOpen: z.number().int(),
  }),
  /** LIVE succeeded payments of the last 30 days, per currency (minor units). */
  volume30d: z.array(z.object({ currency: CurrencySchema, payments: z.number().int(), amount: z.number().int(), fees: z.number().int() })),
  /**
   * The same payments per UTC day and currency (days without a payment are left out; the chart fills them with zero). `date` is `YYYY-MM-DD`.
   * Read-only aggregates: no merchant, customer or payment is identifiable from it.
   */
  series30d: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        currency: CurrencySchema,
        payments: z.number().int(),
        amount: z.number().int(),
      }),
    )
    .default([]),
});
export type AdminOverviewDto = z.infer<typeof AdminOverviewSchema>;

// ── merchants ───────────────────────────────────────────────────────────────
/** Values of the merchants list's `pending` filter. */
export const ADMIN_PENDING_FILTERS = ['face', 'mfa', 'any'] as const;
export type AdminPendingFilter = (typeof ADMIN_PENDING_FILTERS)[number];

export const AdminListMerchantsQuerySchema = z
  .object({
    q: searchText.optional(),
    kycStatus: KycStatusSchema.optional(),
    /** `true` = only blocked accounts, `false` = only active ones. */
    blocked: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    /** Brazilian accounts to chase: `face` = face verification pending, `mfa` = no authenticator, `any` = either of the two. See `AdminPendingSchema`. */
    pending: z.enum(ADMIN_PENDING_FILTERS).optional(),
    limit: limit(),
    cursor,
  })
  .strict();
export type AdminListMerchantsQuery = z.infer<typeof AdminListMerchantsQuerySchema>;

/**
 * What a Brazilian account still owes, for staff to chase (ADR-0031). Only Brazilian accounts are ever pending.
 *  - `face`: the application waits for review and the latest face verification of it is not recorded: `not_sent` (no e-mail yet), `sent` (link valid, not
 *    opened), `opened` (link opened, not recorded) or `expired` (the link no longer works). `null` = nothing pending (also: the feature is off, an
 *    application that is not under review, accounts approved before the feature existed).
 *  - `mfa`: the owner has no authenticator enabled, whatever the verification status.
 */
export const AdminPendingSchema = z.object({
  face: z.enum(['sent', 'opened', 'expired', 'not_sent']).nullable(),
  mfa: z.boolean(),
});
export type AdminPendingDto = z.infer<typeof AdminPendingSchema>;

export const AdminMerchantSchema = z.object({
  accountId: z.string(),
  createdAt: IsoDate,
  kycStatus: KycStatusSchema,
  businessType: BusinessTypeSchema.nullable(),
  country: z.string().nullable(),
  /** Set while the account is blocked (ADR-0016). */
  blockedAt: IsoDate.nullable(),
  owner: AdminOwnerSchema,
  pending: AdminPendingSchema,
});
export type AdminMerchantDto = z.infer<typeof AdminMerchantSchema>;
export const AdminMerchantPageSchema = paginated(AdminMerchantSchema);

export const AdminMerchantDetailSchema = AdminMerchantSchema.extend({
  kycSubmittedAt: IsoDate.nullable(),
  kycReviewedAt: IsoDate.nullable(),
  kycRejectionReason: z.string().nullable(),
  /** Staff name of whoever blocked the account (staff only; the merchant is never told who). */
  blockedBy: z.string().nullable(),
  /** The internal note written when the account was blocked. Staff only: it is NEVER sent to the merchant. */
  blockReason: z.string().nullable(),
  users: z.array(AdminOwnerSchema),
  /** Face verification (Brazil): the state of the latest e-mail and recording. */
  face: AdminFaceSchema.default(ADMIN_FACE_NONE),
  /** Set while the account owes a new face verification (ADR-0036): its money cannot leave. */
  faceHold: AdminFaceHoldSchema.nullable().default(null),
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

/**
 * Blocking a merchant (ADR-0016): no payouts, no payments API, a notice in their dashboard. The reason is an INTERNAL note for the team (it is kept
 * in the audit trail too) and is never shown to the merchant, who is only pointed at support.
 */
export const AdminBlockSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(1, 'Write the reason for the block')
      .max(300)
      // eslint-disable-next-line no-control-regex
      .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'Invalid characters'),
  })
  .strict();
export type AdminBlockRequest = z.infer<typeof AdminBlockSchema>;
/** What block / unblock answer with: the account's state right after the call (the same answer when it was already in that state). */
export const AdminBlockStateSchema = z.object({
  accountId: z.string(),
  blocked: z.boolean(),
  blockedAt: IsoDate.nullable(),
  blockedBy: z.string().nullable(),
  blockReason: z.string().nullable(),
});
export type AdminBlockStateDto = z.infer<typeof AdminBlockStateSchema>;

/**
 * "Send a password reset" for one person of a merchant account (ADR-0035). The link goes ONLY to the address on file: the console never sees it, never
 * sets a password and never signs anyone out. The answer says where it went (masked) and for how long the link works.
 */
export const AdminPasswordResetSentSchema = z.object({
  userId: z.string(),
  /** The address the link was queued for, masked (`a***@example.com`). */
  sentTo: z.string(),
  expiresInMinutes: z.number().int().positive(),
});
export type AdminPasswordResetSentDto = z.infer<typeof AdminPasswordResetSentSchema>;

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
  /** Which processor handled it and ITS reference of the sale (staff only: merchants never receive it, ADR-0046). */
  provider: z.string().nullable(),
  providerRef: z.string().nullable(),
});
export type AdminPaymentDto = z.infer<typeof AdminPaymentSchema>;
export const AdminPaymentPageSchema = paginated(AdminPaymentSchema);

/**
 * Pix codes that were generated and have NOT become a payment (waiting for the payer, or expired): a charge is not a payment until the money is received
 * (ADR-0010), so these are not in the list above and are counted nowhere. Staff see them to reconcile what the partner reports with what we hold.
 */
export const AdminListPixChargesQuerySchema = z
  .object({
    mode: ModeSchema.default('live'),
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
export type AdminListPixChargesQuery = z.infer<typeof AdminListPixChargesQuerySchema>;
export const AdminPixChargeSchema = z.object({
  /** The id of the sale (the checkout session the code belongs to). */
  id: z.string(),
  mode: ModeSchema,
  accountId: z.string(),
  merchantEmail: z.string().nullable(),
  amount: z.number().int(),
  currency: z.literal('BRL'),
  pixStatus: z.enum(['pending', 'expired']),
  failureCode: z.string().nullable(),
  description: z.string().nullable(),
  customerEmail: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  /** The partner's own code of the charge (staff only, ADR-0046). */
  provider: z.string(),
  providerRef: z.string().nullable(),
});
export type AdminPixChargeDto = z.infer<typeof AdminPixChargeSchema>;
export const AdminPixChargePageSchema = paginated(AdminPixChargeSchema);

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
  /** The kind of document the merchant said it is ("rg", "passport"…), its readable name for the merchant's country, and which side. NULL for files from before the country rules. */
  kind: z.string().nullable(),
  kindLabel: z.string().nullable(),
  side: DocumentSideSchema.nullable(),
  /** False when the file no longer fits the rules of the merchant's country / business type (it was uploaded under other rules). */
  counts: z.boolean(),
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
  /** The checklist for the merchant's country and business type: what was required, what is complete, what is missing. */
  documentChecklist: z.array(DocumentRequirementStateSchema),
  payoutAccounts: z.array(AdminPayoutAccountSchema),
  ownerDetail: AdminOwnerSchema,
  /** The face verification (Brazil only, ADR-0031): its state and what the recording contains. */
  face: AdminFaceSchema,
});
export type AdminVerificationDetailDto = z.infer<typeof AdminVerificationDetailSchema>;

/**
 * `POST /verifications/:id/approve`. An empty body approves as before (a Brazilian application needs its face recording). `withoutFace: true` approves WITHOUT
 * the recording and needs the staff member's reason: it is an internal note kept in the audit log, never shown to the merchant.
 */
export const AdminApproveSchema = z
  .object({
    withoutFace: z.literal(true).optional(),
    reason: z.string().trim().min(3, 'Write why the face verification is not needed').max(300).optional(),
  })
  .strict()
  .refine((v) => !v.withoutFace || !!v.reason, { message: 'Write why the face verification is not needed', path: ['reason'] });
export type AdminApproveRequest = z.infer<typeof AdminApproveSchema>;

/** The reason is shown to the merchant: no internal notes. */
export const AdminRejectSchema = z.object({ reason: z.string().trim().min(1, 'Give the merchant a reason').max(300) }).strict();
export type AdminRejectRequest = z.infer<typeof AdminRejectSchema>;

// ── payout accounts ─────────────────────────────────────────────────────────
export const AdminListPayoutAccountsQuerySchema = z
  .object({
    status: PayoutAccountStatusSchema.default('in_review'),
    network: PayoutNetworkSchema.optional(),
    /** `pix` = only Pix keys, `wallet` = only USDT wallets. */
    kind: z.enum(['wallet', 'pix']).optional(),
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
  /** What the member may do (every permission for `admin`). */
  permissions: z.array(StaffPermissionSchema),
  disabledAt: IsoDate.nullable(),
  lastLoginAt: IsoDate.nullable(),
  createdAt: IsoDate,
  /**
   * A reset of the member's sign-in that was started and not finished (ADR-0041): while it exists their password and authenticator do not sign them in.
   * `expired` = the link they were sent ran out of time (send a new one, or cancel the reset). Null = nothing pending. Never carries the link.
   */
  signInReset: z.object({ status: z.enum(['pending', 'expired']), expiresAt: IsoDate, lastSentAt: IsoDate }).nullable(),
});
export type AdminStaffMemberDto = z.infer<typeof AdminStaffMemberSchema>;
export const AdminStaffListSchema = z.object({ data: z.array(AdminStaffMemberSchema) });

// ── fees (ADR-0015) ─────────────────────────────────────────────────────────
const AccountIdSchema = z.string().regex(/^acct_[A-Za-z0-9_-]{16,40}$/, 'Invalid merchant id');

/** One configured rule. `accountId` null = a platform default. */
export const AdminFeeRuleSchema = z.object({
  id: z.string(),
  accountId: z.string().nullable(),
  method: FeeMethodSchema,
  currency: FeeCurrencySchema,
  /** 0 = any number of installments. */
  installments: FeeInstallmentsSchema,
  /** Basis points: 5 % = 500. */
  percentBps: PercentBpsSchema,
  /** Minor units (cents). */
  fixedAmount: FixedAmountSchema,
  updatedAt: IsoDate,
  /** Staff name, or 'System' for the seeded defaults. */
  updatedBy: z.string().nullable(),
});
export type AdminFeeRuleDto = z.infer<typeof AdminFeeRuleSchema>;

/** One row of an effective schedule: what applies to a payment of this kind, and where that rate comes from. */
export const AdminFeeRateSchema = z.object({
  method: z.enum(PAYMENT_METHODS),
  currency: CurrencySchema,
  installments: z.number().int().min(1).max(FEE_LIMITS.maxInstallments),
  percentBps: PercentBpsSchema,
  fixedAmount: FixedAmountSchema,
  source: z.enum(['merchant', 'default', 'fallback']),
  ruleId: z.string().nullable(),
});
export type AdminFeeRateDto = z.infer<typeof AdminFeeRateSchema>;

/** `GET /fees/defaults`: the platform rules and the schedule they produce. */
export const AdminFeeDefaultsSchema = z.object({ rules: z.array(AdminFeeRuleSchema), schedule: z.array(AdminFeeRateSchema) });
export type AdminFeeDefaultsDto = z.infer<typeof AdminFeeDefaultsSchema>;
/** `GET /merchants/:accountId/fees`: the merchant's OWN rules, and the schedule that applies to it (its rules over the defaults). */
export const AdminMerchantFeesSchema = AdminFeeDefaultsSchema.extend({ accountId: z.string() });
export type AdminMerchantFeesDto = z.infer<typeof AdminMerchantFeesSchema>;

/** `PUT /fees/rules`: creates the rule or replaces the one with the same key. Takes effect for payments created afterwards. */
export const AdminFeeRuleUpsertSchema = z
  .object({
    /** null = the platform default. */
    accountId: AccountIdSchema.nullable(),
    method: FeeMethodSchema,
    currency: FeeCurrencySchema,
    installments: FeeInstallmentsSchema,
    percentBps: PercentBpsSchema,
    fixedAmount: FixedAmountSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    const problem = feeRulePairingProblem(v.method, v.currency);
    if (problem) ctx.addIssue({ code: 'custom', path: ['currency'], message: problem });
  });
export type AdminFeeRuleUpsert = z.infer<typeof AdminFeeRuleUpsertSchema>;

/** `GET /fees/preview`: what a payment would be charged right now. Nothing is stored. */
export const AdminFeePreviewQuerySchema = z
  .object({
    accountId: AccountIdSchema.optional(),
    method: z.enum(PAYMENT_METHODS),
    currency: CurrencySchema,
    installments: z.coerce.number().int().min(1).max(FEE_LIMITS.maxInstallments).default(1),
    amount: z.coerce.number().int().min(1).max(MAX_CHARGE),
  })
  .strict()
  .superRefine((v, ctx) => {
    const problem = feeRulePairingProblem(v.method, v.currency);
    if (problem) ctx.addIssue({ code: 'custom', path: ['currency'], message: problem });
  });
export type AdminFeePreviewQuery = z.infer<typeof AdminFeePreviewQuerySchema>;
export const AdminFeePreviewSchema = z.object({
  amount: z.number().int(),
  fee: z.number().int(),
  net: z.number().int(),
  percentBps: PercentBpsSchema,
  fixedAmount: FixedAmountSchema,
  source: z.enum(['merchant', 'default', 'fallback']),
  ruleId: z.string().nullable(),
});
export type AdminFeePreviewDto = z.infer<typeof AdminFeePreviewSchema>;

// ── withdrawals (USDT payouts, ADR-0017) ────────────────────────────────────
/** The withdrawal desk: LIVE withdrawals only (test ones are simulated and never reach staff). Default `pending`, oldest first; other statuses newest first. */
export const AdminListWithdrawalsQuerySchema = z
  .object({
    status: PayoutStatusSchema.default('pending'),
    network: PayoutNetworkSchema.optional(),
    /** `pix` = only Pix withdrawals (ADR-0034), `usdt` = only USDT ones. */
    rail: z.enum(['usdt', 'pix']).optional(),
    q: searchText.optional(),
    limit: limit(),
    cursor,
  })
  .strict();
export type AdminListWithdrawalsQuery = z.infer<typeof AdminListWithdrawalsQuerySchema>;

/** A withdrawal as staff see it. The destination is the MASKED label: the full address comes from `POST /withdrawals/:id/address` (audited). */
export const AdminWithdrawalSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  merchant: z.object({ name: z.string(), email: z.string() }),
  status: PayoutStatusSchema,
  network: PayoutNetworkSchema.nullable(),
  /** `usdt` (default) or `pix`: a Pix withdrawal is paid in BRL to a Pix key, `usdtAmount` is 0 and `fee` is in centavos (ADR-0034). */
  rail: z.enum(['usdt', 'pix']).optional(),
  pixKeyType: PixKeyTypeSchema.nullable().optional(),
  /** Pix only: what the recipient must receive (centavos). */
  netAmount: z.number().int().nullable().optional(),
  endToEndId: z.string().nullable().optional(),
  source: z.enum(['dashboard', 'api']).optional(),
  /** Pix only: a large amount that a staff member must approve before it can be sent, and whether that has happened. */
  needsApproval: z.boolean().optional(),
  approvedAt: IsoDate.nullable().optional(),
  /** Masked wallet label. */
  destination: z.string(),
  /** What left the balance, in the balance's own minor units. */
  amount: z.number().int(),
  currency: CurrencySchema,
  /** The same value in US cents (converted at `exchangeRate` for EUR). */
  grossUsd: z.number().int(),
  fee: z.number().int(),
  /** What staff must send, in USDT cents. */
  usdtAmount: z.number().int(),
  exchangeRate: z.string().nullable(),
  txHash: z.string().nullable(),
  failureReason: z.string().nullable(),
  createdAt: IsoDate,
  /** When staff last moved it (started, completed or failed it), and who. */
  processedAt: IsoDate.nullable(),
  processedBy: z.string().nullable(),
});
export type AdminWithdrawalDto = z.infer<typeof AdminWithdrawalSchema>;
export const AdminWithdrawalPageSchema = paginated(AdminWithdrawalSchema);

/** `POST /withdrawals/:id/address` (needs a fresh authenticator code and is audited): the address to send the USDT to. */
export const AdminWithdrawalAddressSchema = z.object({
  network: PayoutNetworkSchema.nullable(),
  /** The wallet address, or (Pix) the Pix key to pay. */
  address: z.string(),
  /** Pix only: what kind of key `address` is. */
  pixKeyType: PixKeyTypeSchema.optional(),
});
export type AdminWithdrawalAddressDto = z.infer<typeof AdminWithdrawalAddressSchema>;
/** `POST /payout-accounts/:id/address`: the same answer for an approved wallet (or Pix key), for sending by hand. Needs a fresh code, `payouts:process`, and is audited. */
export const AdminPayoutAccountAddressSchema = AdminWithdrawalAddressSchema;
export type AdminPayoutAccountAddressDto = AdminWithdrawalAddressDto;

/** Completing a withdrawal needs the transaction hash; it is checked for the withdrawal's network (shape only, never against the chain). */
export const AdminWithdrawalPaidSchema = z.object({ txHash: z.string().trim().min(1, 'Enter the transaction hash').max(120) }).strict();
export type AdminWithdrawalPaidRequest = z.infer<typeof AdminWithdrawalPaidSchema>;
/** Failing a withdrawal returns the whole amount, fee included, to the merchant's balance; the reason is shown to the merchant. */
export const AdminWithdrawalFailedSchema = AdminRejectSchema;

/** `GET/PUT /payout-settings`: the platform's withdrawal terms. A rate that is null is not set yet (balances of that currency cannot be withdrawn). */
export const AdminPayoutSettingsSchema = z.object({
  feeUsd: z.number().int().min(0).max(PAYOUT_FEE_MAX_USD),
  /** The smallest withdrawal per balance currency, in that currency's minor units (the amount asked for, before conversion and fee). */
  minUsd: z.number().int().min(0),
  minEur: z.number().int().min(0),
  minBrl: z.number().int().min(0),
  eurUsdRatePpm: z.number().int().min(FX_RATE_MIN_PPM).max(FX_RATE_MAX_PPM).nullable(),
  /** USD per 1 BRL in millionths. */
  brlUsdRatePpm: z.number().int().min(BRL_RATE_MIN_PPM).max(BRL_RATE_MAX_PPM).nullable(),
  /** When EITHER rate was last changed. */
  rateUpdatedAt: IsoDate.nullable(),
  /** Limits, in US cents of the USD value of a withdrawal: one withdrawal, and everything requested in a rolling 24 hours (pending ones count). */
  maxWithdrawalUsd: z.number().int(),
  maxDailyUsd: z.number().int(),
  /** Anti-takeover pauses in hours (0 = off): after a wallet was approved, and after the password or the two-factor authentication changed. */
  walletCooloffHours: z.number().int(),
  securityPauseHours: z.number().int(),
  updatedAt: IsoDate.nullable(),
});
export type AdminPayoutSettingsDto = z.infer<typeof AdminPayoutSettingsSchema>;
const limitUsd = z.number().int().min(PAYOUT_LIMIT_BOUNDS.min).max(PAYOUT_LIMIT_BOUNDS.max);
const pauseHours = z.number().int().min(0).max(PAUSE_MAX_HOURS);
export const AdminPayoutSettingsUpdateSchema = z
  .object({
    feeUsd: z.number().int().min(0).max(PAYOUT_FEE_MAX_USD),
    minUsd: z.number().int().min(100).max(PAYOUT_MIN_MAX),
    minEur: z.number().int().min(100).max(PAYOUT_MIN_MAX),
    minBrl: z.number().int().min(100).max(PAYOUT_MIN_MAX),
    /** Omit to leave the rate as it is; a number sets it. (A rate cannot be cleared: EUR withdrawals would silently stop.) */
    eurUsdRatePpm: z.number().int().min(FX_RATE_MIN_PPM).max(FX_RATE_MAX_PPM).optional(),
    brlUsdRatePpm: z.number().int().min(BRL_RATE_MIN_PPM).max(BRL_RATE_MAX_PPM).optional(),
    maxWithdrawalUsd: limitUsd,
    maxDailyUsd: limitUsd,
    walletCooloffHours: pauseHours,
    securityPauseHours: pauseHours,
  })
  .strict()
  .refine((v) => v.maxDailyUsd >= v.maxWithdrawalUsd, {
    path: ['maxDailyUsd'],
    message: 'The daily limit cannot be below the limit of one withdrawal',
  });
export type AdminPayoutSettingsUpdate = z.infer<typeof AdminPayoutSettingsUpdateSchema>;

/**
 * `GET/PUT /merchants/:accountId/payout-terms`: a merchant's OWN fee and limits override the platform's (null = use the platform's). The PUT replaces all
 * three. Amounts are US cents.
 */
const override = (schema: z.ZodNumber) =>
  z.object({ overrideUsd: schema.nullable(), defaultUsd: z.number().int(), effectiveUsd: z.number().int() });
export const AdminMerchantPayoutTermsSchema = z.object({
  fee: override(z.number().int().min(0).max(PAYOUT_FEE_MAX_USD)),
  maxWithdrawal: override(limitUsd),
  maxDaily: override(limitUsd),
});
export type AdminMerchantPayoutTermsDto = z.infer<typeof AdminMerchantPayoutTermsSchema>;
export const AdminMerchantPayoutTermsUpdateSchema = z
  .object({
    feeUsd: z.number().int().min(0).max(PAYOUT_FEE_MAX_USD).nullable(),
    maxWithdrawalUsd: limitUsd.nullable(),
    maxDailyUsd: limitUsd.nullable(),
  })
  .strict();
export type AdminMerchantPayoutTermsUpdate = z.infer<typeof AdminMerchantPayoutTermsUpdateSchema>;
