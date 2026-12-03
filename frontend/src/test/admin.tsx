import { ROLE_PERMISSIONS, closePermissions, requirementsFor, type StaffRole, type StaffSessionDto } from '@cashew/shared';
import { mockApi, unauthorized } from './helpers';

/** A staff session as the API returns it. */
export const staffSession = (role: StaffRole = 'admin', over: Partial<StaffSessionDto> = {}): StaffSessionDto => ({
  staff: { id: 'stf_1', email: 'sam@cash.ew', name: 'Sam Reviewer', role },
  permissions: [...ROLE_PERMISSIONS[role]],
  mustChangePassword: false,
  stepUpUntil: null,
  csrfToken: 'staff-csrf-1',
  expiresAt: '2099-01-01T00:00:00.000Z',
  ...over,
});

export const inFuture = (minutes = 5) => new Date(Date.now() + minutes * 60_000).toISOString();

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
export type Routes = Record<string, Reply | ((url: URL, body: unknown) => Reply)>;

/**
 * Route table keyed "METHOD /path" (query ignored). The merchant session probe is answered "signed out" (a staff member is not a merchant).
 * Anything not listed fails the test loudly.
 */
export function mockStaffApi(routes: Routes) {
  return mockApi((rawUrl, init) => {
    const url = new URL(rawUrl, 'http://localhost');
    const key = `${init.method ?? 'GET'} ${url.pathname}`;
    if (key === 'GET /api/auth/session') return unauthorized;
    const r = routes[key];
    if (!r) return undefined;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    return typeof r === 'function' ? r(url, body) : r;
  });
}

export const ok = { body: { ok: true } };
export const page = <T,>(data: T[], nextCursor: string | null = null) => ({ body: { data, nextCursor } });
export const apiError = (status: number, code: string, message: string, extra: object = {}) => ({
  status,
  body: { error: { code, message, ...extra } },
});

export const merchant = (over: Record<string, unknown> = {}) => ({
  accountId: 'acct_merchant_0000001',
  createdAt: '2026-03-01T10:00:00.000Z',
  kycStatus: 'approved',
  businessType: 'company',
  country: 'DE',
  blockedAt: null,
  owner: {
    userId: 'usr_1',
    name: 'Grace Hopper',
    email: 'grace@acme.test',
    phone: '+4915112345678',
    emailVerified: true,
    mfaEnabled: true,
    lastLoginAt: '2026-04-01T08:00:00.000Z',
    createdAt: '2026-03-01T10:00:00.000Z',
  },
  pending: { face: null, mfa: false },
  ...over,
});

export const payoutAccount = (over: Record<string, unknown> = {}) => ({
  id: 'ba_1',
  accountId: 'acct_merchant_0000001',
  network: 'tron',
  name: 'Main wallet',
  label: 'Tron (TRC20) · TXyz12…9aBc',
  status: 'in_review',
  createdAt: '2026-04-02T09:00:00.000Z',
  reviewedAt: null,
  reviewedBy: null,
  rejectionReason: null,
  owner: { name: 'Grace Hopper', email: 'grace@acme.test' },
  kycStatus: 'approved',
  ...over,
});

const DE_COMPANY_RULES = requirementsFor('DE', 'company');
const rule = (slot: (typeof DE_COMPANY_RULES)[number]['slot']) => {
  const r = DE_COMPANY_RULES.find((x) => x.slot === slot)!;
  return { ...r, accepted: [...r.accepted] };
};
const REGISTRATION_RULE = rule('company_registration');
const IDENTITY_RULE = rule('identity_document');

/** The face verification of a verification detail (ADR-0031): by default, an application of a country that does not need it. */
export const faceVerification = (over: Record<string, unknown> = {}) => ({
  required: false,
  status: 'none',
  emailMasked: null,
  sentAt: null,
  openedAt: null,
  recordedAt: null,
  expiresAt: null,
  sends: 0,
  video: null,
  ...over,
});

export const verificationDetail = (over: Record<string, unknown> = {}) => ({
  accountId: 'acct_merchant_0000001',
  status: 'pending_review',
  businessType: 'company',
  country: 'DE',
  submittedAt: '2026-04-01T09:00:00.000Z',
  reviewedAt: null,
  owner: { name: 'Grace Hopper', email: 'grace@acme.test' },
  rejectionReason: null,
  details: { businessType: 'company', legalName: 'Acme GmbH', registrationNumber: 'HRB 123456', city: 'Berlin' },
  documentChecklist: [
    { ...REGISTRATION_RULE, satisfied: true, chosenKind: 'handelsregisterauszug', missingSides: [] },
    { ...IDENTITY_RULE, satisfied: false, chosenKind: 'national_id', missingSides: ['back'] },
  ],
  documents: [
    {
      id: 'doc_1',
      type: 'company_registration',
      kind: 'handelsregisterauszug',
      kindLabel: 'Handelsregisterauszug',
      side: 'single',
      counts: true,
      originalName: 'register.pdf',
      mime: 'application/pdf',
      sizeBytes: 20480,
      uploadedAt: '2026-04-01T08:30:00.000Z',
    },
  ],
  payoutAccounts: [payoutAccount()],
  ownerDetail: merchant().owner,
  face: faceVerification(),
  ...over,
});

export const staffMember = (over: Record<string, unknown> = {}) => ({
  id: 'stf_2',
  email: 'lee@cash.ew',
  name: 'Lee Support',
  role: 'support',
  permissions: closePermissions(ROLE_PERMISSIONS.support),
  disabledAt: null,
  signInReset: null,
  lastLoginAt: '2026-04-05T10:00:00.000Z',
  createdAt: '2026-01-01T10:00:00.000Z',
  ...over,
});

/** An invitation as the list returns it (never carries a token or a link). */
export const staffInvite = (over: Record<string, unknown> = {}) => ({
  id: 'inv_AAAAAAAAAAAAAAAAAAAA',
  email: 'rita@cash.ew',
  permissions: ['merchants:read', 'payments:read'],
  role: 'custom',
  status: 'pending',
  invitedBy: 'Sam Reviewer',
  createdAt: '2026-04-05T10:00:00.000Z',
  lastSentAt: '2026-04-05T10:00:00.000Z',
  sendCount: 1,
  expiresAt: '2099-04-08T10:00:00.000Z',
  acceptedAt: null,
  ...over,
});

export const overview = {
  merchants: { total: 42, verified: 30, newLast7Days: 5, blocked: 1 },
  queues: { verificationsPending: 3, payoutAccountsInReview: 2, withdrawalsOpen: 4 },
  volume30d: [{ currency: 'USD', payments: 120, amount: 1_234_500, fees: 45_000 }],
};

// ── fees ────────────────────────────────────────────────────────────────────
export const feeRule = (over: Record<string, unknown> = {}) => ({
  id: 'fee_default_usd',
  accountId: null,
  method: '*',
  currency: 'USD',
  installments: 0,
  percentBps: 290,
  fixedAmount: 30,
  updatedAt: '2026-03-01T10:00:00.000Z',
  updatedBy: 'System',
  ...over,
});
export const feeRate = (over: Record<string, unknown> = {}) => ({
  method: 'card',
  currency: 'USD',
  installments: 1,
  percentBps: 290,
  fixedAmount: 30,
  source: 'default',
  ruleId: 'fee_default_usd',
  ...over,
});
export const EUR_DEFAULT = feeRule({ id: 'fee_default_eur', currency: 'EUR', percentBps: 150, fixedAmount: 25 });
/** `GET /api/admin/fees/defaults`: both catch-all rules and the schedule they produce. */
export const feeDefaults = (over: Record<string, unknown> = {}) => ({
  rules: [feeRule(), EUR_DEFAULT],
  schedule: [
    feeRate(),
    feeRate({ method: 'apple_pay' }),
    feeRate({ currency: 'EUR', percentBps: 150, fixedAmount: 25, ruleId: 'fee_default_eur' }),
  ],
  ...over,
});
/** `GET /api/admin/merchants/:id/fees`: no custom rules unless given. */
export const merchantFees = (over: Record<string, unknown> = {}) => ({
  accountId: 'acct_merchant_0000001',
  rules: [],
  schedule: [
    feeRate({ ruleId: 'fee_default_usd' }),
    feeRate({ currency: 'EUR', percentBps: 150, fixedAmount: 25, ruleId: 'fee_default_eur' }),
  ],
  ...over,
});
export const customRule = (over: Record<string, unknown> = {}) =>
  feeRule({
    id: 'fee_custom_0000000001',
    accountId: 'acct_merchant_0000001',
    method: 'card',
    currency: 'USD',
    installments: 0,
    percentBps: 500,
    fixedAmount: 100,
    updatedBy: 'Sam Reviewer',
    ...over,
  });
export const preview = (over: Record<string, unknown> = {}) => ({
  amount: 10_000,
  fee: 600,
  net: 9_400,
  percentBps: 500,
  fixedAmount: 100,
  source: 'merchant',
  ruleId: 'fee_custom_0000000001',
  ...over,
});

// ── withdrawals (ADR-0017) ──────────────────────────────────────────────────
export const withdrawal = (over: Record<string, unknown> = {}) => ({
  id: 'po_0000000000000001',
  accountId: 'acct_merchant_0000001',
  merchant: { name: 'Grace Hopper', email: 'grace@acme.test' },
  status: 'pending',
  network: 'tron',
  destination: 'Tron (TRC20) · TXyz12…9aBc',
  amount: 10_000,
  currency: 'USD',
  grossUsd: 10_000,
  fee: 500,
  usdtAmount: 9_500,
  exchangeRate: null,
  txHash: null,
  failureReason: null,
  createdAt: '2026-04-03T09:00:00.000Z',
  processedAt: null,
  processedBy: null,
  ...over,
});
/** `GET /api/admin/payout-settings`: the platform's withdrawal terms. */
export const payoutSettings = (over: Record<string, unknown> = {}) => ({
  feeUsd: 500,
  minUsd: 10_000,
  minEur: 10_000,
  minBrl: 10_000,
  eurUsdRatePpm: 1_085_000,
  brlUsdRatePpm: 180_000,
  rateUpdatedAt: '2026-04-01T08:00:00.000Z',
  maxWithdrawalUsd: 5_000_000,
  maxDailyUsd: 10_000_000,
  walletCooloffHours: 24,
  securityPauseHours: 24,
  updatedAt: '2026-04-01T08:00:00.000Z',
  ...over,
});
/** `GET /api/admin/merchants/:id/payout-terms`: the platform's terms with no override unless given. */
export const merchantPayoutTerms = (over: Record<string, unknown> = {}) => ({
  fee: { overrideUsd: null, defaultUsd: 500, effectiveUsd: 500 },
  maxWithdrawal: { overrideUsd: null, defaultUsd: 5_000_000, effectiveUsd: 5_000_000 },
  maxDaily: { overrideUsd: null, defaultUsd: 10_000_000, effectiveUsd: 10_000_000 },
  ...over,
});

// ── Acquirer (the payment provider's keys) ──────────────────────────────────
export const acquirerMode = (mode: 'test' | 'live', over: Record<string, unknown> = {}) => ({
  mode,
  source: 'none',
  configured: false,
  state: 'ok',
  secretKeyHint: null,
  publishableKey: null,
  webhookSecretHint: null,
  providerAccount: null,
  verifiedAt: null,
  updatedAt: null,
  updatedBy: null,
  webhookUrl: `https://pay.example.test/webhooks/stripe/${mode}`,
  ...over,
});
/** The status of the Stripe card: what the console shows for the test and the live mode. */
export const acquirerStatus = (test: Record<string, unknown> = {}, live: Record<string, unknown> = {}) => ({
  providers: [{ provider: 'stripe', label: 'Stripe', modes: [acquirerMode('test', test), acquirerMode('live', live)] }],
});
/** A mode with keys saved in the console. */
export const savedKeys = (mode: 'test' | 'live', over: Record<string, unknown> = {}) => ({
  source: 'admin',
  configured: true,
  secretKeyHint: `sk_${mode}_…a1b2`,
  publishableKey: `pk_${mode}_publishableBODY1234`,
  webhookSecretHint: 'whsec_…c3d4',
  providerAccount: 'acct_1AbCdEf',
  verifiedAt: '2026-11-14T10:00:00.000Z',
  updatedAt: '2026-11-14T10:00:00.000Z',
  updatedBy: 'Sam Admin',
  ...over,
});
