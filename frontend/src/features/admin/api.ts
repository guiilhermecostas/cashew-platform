import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  AdminAuditPageSchema,
  AdminMerchantDetailSchema,
  AdminMerchantPageSchema,
  AdminOverviewSchema,
  AdminPaymentPageSchema,
  AdminPayoutAccountPageSchema,
  AdminStaffListSchema,
  AdminVerificationDetailSchema,
  AdminVerificationPageSchema,
  type AdminListAuditQuery,
  type AdminListMerchantsQuery,
  type AdminListPaymentsQuery,
  type AdminListPayoutAccountsQuery,
  type AdminListVerificationsQuery,
} from '@cashew/shared';
import { get, post, type ApiOptions } from '../../lib/api';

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
function usePagedList<T>(
  key: readonly unknown[],
  path: string,
  schema: z.ZodType<Page<T>>,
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

// ── decisions (each one needs a fresh authenticator code, see StaffActionDialog) ──
export const approveVerification = (accountId: string) => adminPost(`/verifications/${enc(accountId)}/approve`, {});
export const rejectVerification = (accountId: string, reason: string) => adminPost(`/verifications/${enc(accountId)}/reject`, { reason });
export const approvePayoutAccount = (id: string) => adminPost(`/payout-accounts/${enc(id)}/approve`, {});
export const rejectPayoutAccount = (id: string, reason: string) => adminPost(`/payout-accounts/${enc(id)}/reject`, { reason });
export const setStaffDisabled = (id: string, disabled: boolean) => adminPost(`/staff/${enc(id)}/${disabled ? 'disable' : 'enable'}`, {});
