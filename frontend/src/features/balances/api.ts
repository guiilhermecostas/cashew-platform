import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import {
  BalancesResponseSchema,
  CURRENCIES,
  PayoutPageSchema,
  PayoutReadinessSchema,
  PayoutSchema,
  WithdrawalTermsSchema,
  type BalanceDto,
  type CreatePayoutRequest,
  type Mode,
  type PayoutDto,
} from '@cashew/shared';
import { get, post } from '../../lib/api';
import { useInvalidateMoney } from '../payments/api';

/** `enabled` false = the person's role does not include balances: nothing is requested. */
export function useBalances(mode: Mode, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['balances', mode],
    queryFn: () => get('/api/balances', { schema: BalancesResponseSchema, query: { mode } }),
    select: (r) => ({ settlementDays: r.settlementDays, balances: orderBalances(r.balances) }),
  });
}

/** Always one entry per supported currency, in a stable order (a missing currency counts as zero). */
export function orderBalances(list: BalanceDto[]): BalanceDto[] {
  return CURRENCIES.map((currency) => list.find((b) => b.currency === currency) ?? { currency, available: 0, pending: 0 });
}

/** `paid`, `failed` and `canceled` are final: nothing moves them any more, so nothing needs polling. */
export const isFinalPayout = (p: Pick<PayoutDto, 'status'>) => p.status === 'paid' || p.status === 'failed' || p.status === 'canceled';
export const POLL_MS = 15_000;

export function usePayouts(mode: Mode) {
  return useInfiniteQuery({
    queryKey: ['payouts', mode],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => get('/api/payouts', { schema: PayoutPageSchema, query: { mode, limit: 25, cursor: pageParam } }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Poll only while something is still moving; react-query pauses the interval in background tabs.
    refetchInterval: (query) => (query.state.data?.pages.some((pg) => pg.data.some((p) => !isFinalPayout(p))) ? POLL_MS : false),
  });
}

/**
 * Requesting a withdrawal. `idempotencyKey` identifies THIS request: the same key with the same body can never create a second withdrawal (a retry after
 * a timeout, a double click), so the dialog keeps one key per request and only makes a new one when the user changes what is being asked.
 */
export function useCreatePayout() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }: { body: CreatePayoutRequest; idempotencyKey: string }) =>
      post('/api/payouts', body, { schema: PayoutSchema, headers: { 'idempotency-key': idempotencyKey } }),
    onSuccess: () => invalidate(),
  });
}

/** Cancels a PENDING withdrawal: everything goes back to the balance. A live one needs a fresh authenticator code. */
export function useCancelPayout() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: ({ id, totpCode }: { id: string; totpCode?: string }) =>
      post(`/api/payouts/${encodeURIComponent(id)}/cancel`, totpCode ? { totpCode } : {}, { schema: PayoutSchema }),
    onSuccess: () => invalidate(),
  });
}

export const withdrawalTermsKey = ['withdrawal-terms'] as const;
/** What a withdrawal costs and needs for THIS merchant (fee, minimums, EUR rate, limits, pauses). The preview is computed from it with `quoteWithdrawal`. */
export function useWithdrawalTerms(enabled = true) {
  return useQuery({
    enabled,
    queryKey: withdrawalTermsKey,
    queryFn: () => get('/api/payouts/terms', { schema: WithdrawalTermsSchema }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
  });
}

export const payoutReadinessKey = ['payout-readiness'] as const;

/**
 * What a LIVE withdrawal still needs (GET /api/payouts/readiness; advisory, POST /api/payouts stays the authority). Live mode only. Never served from a
 * cache: after the user fixes something in Settings and comes back, the checklist must be current.
 */
export function usePayoutReadiness(mode: Mode) {
  return useQuery({
    enabled: mode === 'live', // test withdrawals have no requirements: nothing to ask
    queryKey: [...payoutReadinessKey, mode],
    queryFn: () => get('/api/payouts/readiness', { schema: PayoutReadinessSchema, query: { mode } }),
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    retry: 1,
  });
}
