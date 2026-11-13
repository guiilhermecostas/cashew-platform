import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import {
  BalancesResponseSchema,
  CURRENCIES,
  PayoutPageSchema,
  PayoutSchema,
  type BalanceDto,
  PayoutReadinessSchema,
  type CreatePayoutRequest,
  type Currency,
  type Mode,
  type PayoutDto,
} from '@cashew/shared';
import { get, post } from '../../lib/api';
import { useInvalidateMoney } from '../payments/api';

export function useBalances(mode: Mode) {
  return useQuery({
    queryKey: ['balances', mode],
    queryFn: () => get('/api/balances', { schema: BalancesResponseSchema, query: { mode } }),
    select: (r) => ({ settlementDays: r.settlementDays, balances: orderBalances(r.balances) }),
  });
}

/** Always one entry per supported currency, in a stable order (a missing currency counts as zero). */
export function orderBalances(list: BalanceDto[]): BalanceDto[] {
  return CURRENCIES.map((currency) => list.find((b) => b.currency === currency) ?? { currency, available: 0, pending: 0 });
}

export const isFinalPayout = (p: Pick<PayoutDto, 'status'>) => p.status === 'paid' || p.status === 'failed';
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

export function useCreatePayout() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: (body: CreatePayoutRequest) => post('/api/payouts', body, { schema: PayoutSchema }),
    onSuccess: () => invalidate(),
  });
}

export const payoutReadinessKey = ['payout-readiness'] as const;

/**
 * What a payout in this mode/currency still needs (GET /api/payouts/readiness; advisory, POST /api/payouts stays the authority).
 * Live mode only. Never served from a cache: after the user fixes something in Settings and comes back, the checklist must be current.
 */
export function usePayoutReadiness(mode: Mode, currency: Currency) {
  return useQuery({
    enabled: mode === 'live', // test payouts have no requirements: nothing to ask
    queryKey: [...payoutReadinessKey, mode, currency],
    queryFn: () => get('/api/payouts/readiness', { schema: PayoutReadinessSchema, query: { mode, currency } }),
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    retry: 1,
  });
}
