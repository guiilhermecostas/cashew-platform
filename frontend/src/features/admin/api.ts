import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  AcquirerSaveResultSchema,
  AdminChargebackDetailSchema,
  AdminChargebackPageSchema,
  MbwayAcquirerSaveResultSchema,
  MbwayAcquirerStatusSchema,
  PixAcquirerSaveResultSchema,
  PixAcquirerStatusSchema,
  AcquirerStatusSchema,
  AdminAuditPageSchema,
  AdminBlockStateSchema,
  AdminFaceRecheckSchema,
  AdminPasswordResetSentSchema,
  AdminFeeDefaultsSchema,
  AdminFeePreviewSchema,
  AdminFeeRuleSchema,
  AdminMerchantFeesSchema,
  AdminMerchantReserveSchema,
  AdminReserveDetailSchema,
  AdminReservePageSchema,
  AdminReserveReleaseResultSchema,
  AdminMerchantDetailSchema,
  AdminMerchantPageSchema,
  AdminMerchantPayoutTermsSchema,
  AdminOverviewSchema,
  AdminPayoutSettingsSchema,
  AdminPayoutAccountAddressSchema,
  AdminWithdrawalAddressSchema,
  AdminWithdrawalPageSchema,
  AdminWithdrawalSchema,
  AdminPaymentPageSchema,
  AdminPixChargePageSchema,
  AdminPayoutAccountPageSchema,
  AdminStaffListSchema,
  AdminVerificationDetailSchema,
  AdminVerificationPageSchema,
  type AcquirerKeysRequest,
  type MbwayAcquirerKeysRequest,
  type PixAcquirerKeysRequest,
  type AcquirerProvider,
  type AcquirerRemoveRequest,
  type AdminChargebackDecision,
  type AdminChargebackRegister,
  type AdminFeePreviewQuery,
  type AdminListChargebacksQuery,
  type AdminFeeRuleUpsert,
  type AdminListAuditQuery,
  type AdminListReservesQuery,
  type AdminReserveLock,
  type AdminReserveRelease,
  type ReserveTermsUpdate,
  type AdminListMerchantsQuery,
  type AdminListPaymentsQuery,
  type AdminListPixChargesQuery,
  type AdminListPayoutAccountsQuery,
  type AdminListVerificationsQuery,
  type AdminListWithdrawalsQuery,
  type AdminMerchantPayoutTermsUpdate,
  type AdminPayoutSettingsUpdate,
  type Mode,
} from '@cashew/shared';
import { api, get, post, type ApiOptions } from '../../lib/api';

/**
 * Every call of the staff console goes through here: the `admin` realm gives it its own CSRF token and its own 401 handling.
 * Query keys all start with `ADMIN_KEY`, so signing out can drop everything the console ever loaded in one call.
 */
export const ADMIN_KEY = 'admin';
export const ADMIN_BASE = '/api/admin';

type Query = Record<string, string | number | boolean | undefined | null>;
type GetOptions<T> = Omit<ApiOptions<T>, 'method' | 'body' | 'realm'>;

export const adminGet = <T>(path: string, o: GetOptions<T> = {}) => get<T>(`${ADMIN_BASE}${path}`, { ...o, realm: 'admin' });
export const adminPost = <T>(path: string, body?: unknown, o: GetOptions<T> = {}) =>
  post<T>(`${ADMIN_BASE}${path}`, body, { ...o, realm: 'admin' });

export const adminPut = <T>(path: string, body: unknown, o: GetOptions<T> = {}) =>
  api<T>(`${ADMIN_BASE}${path}`, { ...o, method: 'PUT', body, realm: 'admin' });
export const adminDelete = <T>(path: string, o: GetOptions<T> = {}) =>
  api<T>(`${ADMIN_BASE}${path}`, { ...o, method: 'DELETE', realm: 'admin' });

const enc = encodeURIComponent;

/**
 * Pages that may hold personal data (names, e-mail addresses, application details) are not kept in the cache once nobody looks at
 * them (`gcTime: 0`); the rest follows the app defaults. Everything is dropped at sign-out either way.
 */
const SENSITIVE = { gcTime: 0 } as const;

/** Drops empty values so they are not sent. */
const clean = (q: Record<string, string | number | boolean | undefined | null>): Query =>
  Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== ''));

interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

/** Cursor-paginated list. A new filter starts again from the first page; the old rows stay on screen until the new ones arrive. */
function usePagedList<P extends Page<unknown>>(
  key: readonly unknown[],
  path: string,
  schema: z.ZodType<P>,
  query: Query,
  opts: { sensitive?: boolean; enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    queryKey: [ADMIN_KEY, ...key, query],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => adminGet(path, { schema, signal, query: clean({ ...query, cursor: pageParam }) }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
    ...(opts.sensitive ? SENSITIVE : {}),
  });
}

export const useOverview = () =>
  useQuery({ queryKey: [ADMIN_KEY, 'overview'], queryFn: ({ signal }) => adminGet('/overview', { schema: AdminOverviewSchema, signal }) });

export const useMerchants = (q: Omit<AdminListMerchantsQuery, 'cursor'>) =>
  usePagedList(['merchants'], '/merchants', AdminMerchantPageSchema, { ...q }, { sensitive: true });

export const useMerchant = (accountId: string) =>
  useQuery({
    queryKey: [ADMIN_KEY, 'merchant', accountId],
    queryFn: ({ signal }) => adminGet(`/merchants/${enc(accountId)}`, { schema: AdminMerchantDetailSchema, signal }),
    ...SENSITIVE,
  });

export const usePayments = (q: Omit<AdminListPaymentsQuery, 'cursor'>) =>
  usePagedList(['payments'], '/payments', AdminPaymentPageSchema, { ...q }, { sensitive: true });

/** Pix codes that are not payments (waiting for the payer, or expired): shown next to the payments, counted nowhere. */
export const usePixCharges = (q: Omit<AdminListPixChargesQuery, 'cursor'>, enabled = true) =>
  usePagedList(['pix-charges'], '/pix-charges', AdminPixChargePageSchema, { ...q }, { sensitive: true, enabled });

export const useVerifications = (q: Omit<AdminListVerificationsQuery, 'cursor'>) =>
  usePagedList(['verifications'], '/verifications', AdminVerificationPageSchema, { ...q }, { sensitive: true });

export const useVerification = (accountId: string) =>
  useQuery({
    queryKey: [ADMIN_KEY, 'verification', accountId],
    queryFn: ({ signal }) => adminGet(`/verifications/${enc(accountId)}`, { schema: AdminVerificationDetailSchema, signal }),
    ...SENSITIVE,
  });

export const usePayoutAccounts = (q: Omit<AdminListPayoutAccountsQuery, 'cursor'>) =>
  usePagedList(['payout-accounts'], '/payout-accounts', AdminPayoutAccountPageSchema, { ...q }, { sensitive: true });

export const useAudit = (q: Omit<AdminListAuditQuery, 'cursor'>, enabled = true) =>
  usePagedList(['audit'], '/audit', AdminAuditPageSchema, { ...q }, { enabled });

export const useStaffList = (enabled = true) =>
  useQuery({
    queryKey: [ADMIN_KEY, 'staff'],
    queryFn: ({ signal }) => adminGet('/staff', { schema: AdminStaffListSchema, signal }),
    enabled,
    ...SENSITIVE,
  });

/** Where a verification document is downloaded from: a plain same-origin link (the browser sends the staff cookie; nothing is held in JS). */
export const documentUrl = (accountId: string, docId: string) =>
  `${ADMIN_BASE}/verifications/${enc(accountId)}/documents/${enc(docId)}/download`;

/**
 * The recording of a face verification (ADR-0031): a plain same-origin URL for `<video src>` (the browser sends the staff cookie and asks for ranges;
 * the server decrypts while it streams and audits the view). Nothing is held in JS.
 */
export const faceVideoUrl = (accountId: string) => `${ADMIN_BASE}/verifications/${enc(accountId)}/face/video`;
/** Sends the person a new e-mail with the link (the older link stops working). The server limits how often; its message says when to try again. */
/** Re-verification of an APPROVED account (ADR-0036): ask for it (money stops leaving until it is recorded), send a new e-mail, or cancel it. */
export const requestFaceRecheck = (accountId: string) =>
  adminPost(`/merchants/${enc(accountId)}/face-recheck`, {}, { schema: AdminFaceRecheckSchema });
export const resendFaceRecheck = (accountId: string) =>
  adminPost(`/merchants/${enc(accountId)}/face-recheck/resend`, {}, { schema: AdminFaceRecheckSchema });
export const cancelFaceRecheck = (accountId: string) =>
  adminPost(`/merchants/${enc(accountId)}/face-recheck/cancel`, {}, { schema: AdminFaceRecheckSchema });
export const resendFaceEmail = (accountId: string) => adminPost(`/verifications/${enc(accountId)}/face/resend`, {});

// ── decisions (each one needs a fresh authenticator code, see StaffActionDialog) ──
export const approveVerification = (accountId: string) => adminPost(`/verifications/${enc(accountId)}/approve`, {});
/** Approves WITHOUT the face recording: the reason is an internal note kept in the audit log (never shown to the merchant). */
export const approveVerificationWithoutFace = (accountId: string, reason: string) =>
  adminPost(`/verifications/${enc(accountId)}/approve`, { withoutFace: true, reason });
export const rejectVerification = (accountId: string, reason: string) => adminPost(`/verifications/${enc(accountId)}/reject`, { reason });
export const approvePayoutAccount = (id: string) => adminPost(`/payout-accounts/${enc(id)}/approve`, {});
export const rejectPayoutAccount = (id: string, reason: string) => adminPost(`/payout-accounts/${enc(id)}/reject`, { reason });
// Blocking (ADR-0016): the reason is an internal note, never shown to the merchant.
export const blockMerchant = (accountId: string, reason: string) =>
  adminPost(`/merchants/${enc(accountId)}/block`, { reason }, { schema: AdminBlockStateSchema });
export const sendPasswordReset = (accountId: string, userId: string) =>
  adminPost(`/merchants/${enc(accountId)}/users/${enc(userId)}/password-reset`, {}, { schema: AdminPasswordResetSentSchema });
export const unblockMerchant = (accountId: string) =>
  adminPost(`/merchants/${enc(accountId)}/unblock`, {}, { schema: AdminBlockStateSchema });
export const setStaffDisabled = (id: string, disabled: boolean) => adminPost(`/staff/${enc(id)}/${disabled ? 'disable' : 'enable'}`, {});

// ── fees (ADR-0015) ─────────────────────────────────────────────────────────
export const FEES_KEY = [ADMIN_KEY, 'fees'] as const;

/** The rules of a merchant (its own, plus the schedule they produce over the defaults), or the platform's defaults when `accountId` is null. */
export const useFees = (accountId: string | null) =>
  useQuery({
    queryKey: [...FEES_KEY, accountId ?? 'defaults'],
    queryFn: ({ signal }) =>
      accountId === null
        ? adminGet('/fees/defaults', { schema: AdminFeeDefaultsSchema, signal })
        : adminGet(`/merchants/${enc(accountId)}/fees`, { schema: AdminMerchantFeesSchema, signal }),
  });

/** What a payment would be charged right now (the server's own calculation). `null` = the form is not complete yet, nothing is asked. */
export const useFeePreview = (params: AdminFeePreviewQuery | null) =>
  useQuery({
    queryKey: [...FEES_KEY, 'preview', params],
    enabled: params !== null,
    queryFn: ({ signal }) =>
      adminGet('/fees/preview', {
        schema: AdminFeePreviewSchema,
        signal,
        query: clean({ ...params }),
      }),
    placeholderData: keepPreviousData,
  });

export const saveFeeRule = (body: AdminFeeRuleUpsert) => adminPut('/fees/rules', body, { schema: AdminFeeRuleSchema });
export const deleteFeeRule = (id: string) => adminDelete(`/fees/rules/${enc(id)}`);

// ── withdrawals (USDT payouts, ADR-0017) ────────────────────────────────────
export const useWithdrawals = (q: Omit<AdminListWithdrawalsQuery, 'cursor'>) =>
  usePagedList(['withdrawals'], '/withdrawals', AdminWithdrawalPageSchema, { ...q }, { sensitive: true });

// Each one needs a fresh authenticator code (see StaffActionDialog).
export const startWithdrawal = (id: string) => adminPost(`/withdrawals/${enc(id)}/start`, {}, { schema: AdminWithdrawalSchema });
export const payWithdrawal = (id: string, txHash: string) =>
  adminPost(`/withdrawals/${enc(id)}/paid`, { txHash }, { schema: AdminWithdrawalSchema });
/** A Pix withdrawal is completed with the bank's end-to-end id of the payment (ADR-0034). */
export const payPixWithdrawal = (id: string, endToEndId: string) =>
  adminPost(`/withdrawals/${enc(id)}/paid`, { endToEndId }, { schema: AdminWithdrawalSchema });
/** A large Pix withdrawal waits for an administrator's approval before it can be started or paid. */
export const approveWithdrawal = (id: string) => adminPost(`/withdrawals/${enc(id)}/approve`, {}, { schema: AdminWithdrawalSchema });
export const failWithdrawal = (id: string, reason: string) =>
  adminPost(`/withdrawals/${enc(id)}/failed`, { reason }, { schema: AdminWithdrawalSchema });
/** The address to send the USDT to: audited on the server, one withdrawal at a time, and never kept in the query cache. */
export const revealWithdrawalAddress = (id: string) =>
  adminPost(`/withdrawals/${enc(id)}/address`, {}, { schema: AdminWithdrawalAddressSchema });

/** The full address of an approved wallet, for sending by hand: audited on the server, one wallet at a time, and never kept in the query cache. */
export const revealPayoutAccountAddress = (id: string) =>
  adminPost(`/payout-accounts/${enc(id)}/address`, {}, { schema: AdminPayoutAccountAddressSchema });

export const PAYOUT_SETTINGS_KEY = [ADMIN_KEY, 'payout-settings'] as const;
export const usePayoutSettings = () =>
  useQuery({
    queryKey: PAYOUT_SETTINGS_KEY,
    queryFn: ({ signal }) => adminGet('/payout-settings', { schema: AdminPayoutSettingsSchema, signal }),
  });
export const savePayoutSettings = (body: AdminPayoutSettingsUpdate) =>
  adminPut('/payout-settings', body, { schema: AdminPayoutSettingsSchema });

export const useMerchantPayoutTerms = (accountId: string) =>
  useQuery({
    queryKey: [ADMIN_KEY, 'merchant-payout-terms', accountId],
    queryFn: ({ signal }) => adminGet(`/merchants/${enc(accountId)}/payout-terms`, { schema: AdminMerchantPayoutTermsSchema, signal }),
  });
export const saveMerchantPayoutTerms = (accountId: string, body: AdminMerchantPayoutTermsUpdate) =>
  adminPut(`/merchants/${enc(accountId)}/payout-terms`, body, { schema: AdminMerchantPayoutTermsSchema });

// ── the payment provider's keys (Acquirer): ADR-0019 ──────────────────────────
/** The status holds only masked hints, but it is admin-only: not kept once nobody looks at it. The keys themselves are NEVER in any query: they travel in mutations only. */
export const ACQUIRER_KEY = [ADMIN_KEY, 'acquirer'] as const;
export const useAcquirer = () =>
  useQuery({
    queryKey: ACQUIRER_KEY,
    queryFn: ({ signal }) => adminGet('/acquirer', { schema: AcquirerStatusSchema, signal }),
    ...SENSITIVE,
  });
/** Adds or replaces keys. The authenticator code travels in the body and is checked, then spent, by the server. */
// A wrong authenticator code answers 401 `mfa_invalid`: that is an answer to show on the code field, not the end of the session (`expect401`).
export const saveAcquirerKeys = (provider: AcquirerProvider, mode: Mode, body: AcquirerKeysRequest) =>
  adminPut(`/acquirer/${provider}/${mode}`, body, { schema: AcquirerSaveResultSchema, expect401: true });
export const removeAcquirerKeys = (provider: AcquirerProvider, mode: Mode, body: AcquirerRemoveRequest) =>
  api(`${ADMIN_BASE}/acquirer/${provider}/${mode}`, { method: 'DELETE', body, realm: 'admin', expect401: true });

// ── MB WAY credentials (ADR-0022): one LIVE set; the partner has no test environment ──
export const MBWAY_ACQUIRER_KEY = [ADMIN_KEY, 'acquirer', 'mbway'] as const;
export const useMbwayAcquirer = () =>
  useQuery({
    queryKey: MBWAY_ACQUIRER_KEY,
    queryFn: ({ signal }) => adminGet('/acquirer/mbway', { schema: MbwayAcquirerStatusSchema, signal }),
    ...SENSITIVE,
  });
export const saveMbwayCredentials = (body: MbwayAcquirerKeysRequest) =>
  adminPut('/acquirer/mbway', body, { schema: MbwayAcquirerSaveResultSchema, expect401: true });
/** Checks the credentials with the partner and saves nothing. */
export const verifyMbwayCredentials = (body: MbwayAcquirerKeysRequest) =>
  adminPost('/acquirer/mbway/verify', body, { schema: MbwayAcquirerSaveResultSchema, expect401: true });
export const removeMbwayCredentials = (body: AcquirerRemoveRequest) =>
  api(`${ADMIN_BASE}/acquirer/mbway`, { method: 'DELETE', body, realm: 'admin', expect401: true });

// ── Pix credentials (ADR-0032): one LIVE set; the partner has no test environment ──
export const PIX_ACQUIRER_KEY = [ADMIN_KEY, 'acquirer', 'pix'] as const;
export const usePixAcquirer = () =>
  useQuery({
    queryKey: PIX_ACQUIRER_KEY,
    queryFn: ({ signal }) => adminGet('/acquirer/pix', { schema: PixAcquirerStatusSchema, signal }),
    ...SENSITIVE,
  });
export const savePixCredentials = (body: PixAcquirerKeysRequest) =>
  adminPut('/acquirer/pix', body, { schema: PixAcquirerSaveResultSchema, expect401: true });
/** Checks the credentials with the partner and saves nothing. */
export const verifyPixCredentials = (body: PixAcquirerKeysRequest) =>
  adminPost('/acquirer/pix/verify', body, { schema: PixAcquirerSaveResultSchema, expect401: true });
export const removePixCredentials = (body: AcquirerRemoveRequest) =>
  api(`${ADMIN_BASE}/acquirer/pix`, { method: 'DELETE', body, realm: 'admin', expect401: true });

// ── chargebacks (ADR-0029) ──────────────────────────────────────────────────
export const useChargebacks = (q: Omit<AdminListChargebacksQuery, 'cursor'>) =>
  usePagedList(['chargebacks'], '/chargebacks', AdminChargebackPageSchema, { ...q }, { sensitive: true });

export const useChargeback = (id: string) =>
  useQuery({
    queryKey: [ADMIN_KEY, 'chargeback', id],
    queryFn: ({ signal }) => adminGet(`/chargebacks/${enc(id)}`, { schema: AdminChargebackDetailSchema, signal }),
    ...SENSITIVE,
  });

// Each one needs the step-up (a recent authenticator code, see StaffActionDialog). The merchant's answer is never sent from here.
export const registerChargeback = (body: AdminChargebackRegister) =>
  adminPost('/chargebacks', body, { schema: AdminChargebackDetailSchema });
export const decideChargeback = (id: string, body: AdminChargebackDecision) =>
  adminPost(`/chargebacks/${enc(id)}/decision`, body, { schema: AdminChargebackDetailSchema });
export const addChargebackNote = (id: string, text: string) =>
  adminPost(`/chargebacks/${enc(id)}/notes`, { text }, { schema: AdminChargebackDetailSchema });

// ── rolling reserves (ADR-0030) ─────────────────────────────────────────────
export const useReserves = (q: Omit<AdminListReservesQuery, 'cursor'>) =>
  usePagedList(['reserves'], '/reserves', AdminReservePageSchema, { ...q }, { sensitive: true });

export const useReserve = (id: string) =>
  useQuery({
    queryKey: [ADMIN_KEY, 'reserve', id],
    queryFn: ({ signal }) => adminGet(`/reserves/${enc(id)}`, { schema: AdminReserveDetailSchema, signal }),
    ...SENSITIVE,
  });

export const merchantReserveKey = (accountId: string) => [ADMIN_KEY, 'merchant-reserve', accountId] as const;
export const useMerchantReserve = (accountId: string) =>
  useQuery({
    queryKey: merchantReserveKey(accountId),
    queryFn: ({ signal }) => adminGet(`/merchants/${enc(accountId)}/reserve`, { schema: AdminMerchantReserveSchema, signal }),
    ...SENSITIVE,
  });

/** The terms need the step-up (see StaffActionDialog). */
export const saveReserveTerms = (accountId: string, body: ReserveTermsUpdate) =>
  adminPut(`/merchants/${enc(accountId)}/reserve`, body, { schema: AdminMerchantReserveSchema });
/**
 * Releasing and locking need a FRESH authenticator code in the body (checked, then spent by the server). A wrong code answers 401 `mfa_invalid`:
 * that is an answer to show on the code field, not the end of the session (`expect401`).
 */
export const releaseReserves = (body: AdminReserveRelease) =>
  adminPost('/reserves/release', body, { schema: AdminReserveReleaseResultSchema, expect401: true });
export const lockReserve = (accountId: string, body: AdminReserveLock) =>
  adminPost(`/merchants/${enc(accountId)}/reserve/lock`, body, { schema: AdminMerchantReserveSchema, expect401: true });
