import { ROLE_PERMISSIONS, type StaffRole, type StaffSessionDto } from '@cashew/shared';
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
  ...over,
});

export const payoutAccount = (over: Record<string, unknown> = {}) => ({
  id: 'ba_1',
  accountId: 'acct_merchant_0000001',
  currency: 'EUR',
  holder: 'Acme GmbH',
  label: 'IBAN •••• 4321',
  status: 'in_review',
  createdAt: '2026-04-02T09:00:00.000Z',
  reviewedAt: null,
  reviewedBy: null,
  rejectionReason: null,
  owner: { name: 'Grace Hopper', email: 'grace@acme.test' },
  kycStatus: 'approved',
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
  documents: [
    {
      id: 'doc_1',
      type: 'company_registration',
      originalName: 'register.pdf',
      mime: 'application/pdf',
      sizeBytes: 20480,
      uploadedAt: '2026-04-01T08:30:00.000Z',
    },
  ],
  payoutAccounts: [payoutAccount()],
  ownerDetail: merchant().owner,
  ...over,
});

export const staffMember = (over: Record<string, unknown> = {}) => ({
  id: 'stf_2',
  email: 'lee@cash.ew',
  name: 'Lee Support',
  role: 'support',
  disabledAt: null,
  lastLoginAt: '2026-04-05T10:00:00.000Z',
  createdAt: '2026-01-01T10:00:00.000Z',
  ...over,
});

export const overview = {
  merchants: { total: 42, verified: 30, newLast7Days: 5 },
  queues: { verificationsPending: 3, payoutAccountsInReview: 2 },
  volume30d: [{ currency: 'USD', payments: 120, amount: 1_234_500, fees: 45_000 }],
};
