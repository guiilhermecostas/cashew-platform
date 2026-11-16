import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChargebackDetailSchema,
  ChargebackPageSchema,
  ChargebackSummarySchema,
  type ChargebackReason,
  type Mode,
  type RespondChargebackRequest,
} from '@cashew/shared';
import { get, post } from '../../lib/api';
import { filtersKey, filtersToQuery, type ChargebackFilters } from './filters';

export const CHARGEBACKS_PAGE_SIZE = 25;
const ROOT = ['chargebacks'] as const;

/** The chargebacks of the header's mode, narrowed by the filters. The rows of the previous result stay until the new ones arrive. */
export function useChargebacksList(mode: Mode, filters: ChargebackFilters) {
  return useInfiniteQuery({
    queryKey: [...ROOT, 'list', mode, filtersKey(filters)],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      get('/api/chargebacks', {
        schema: ChargebackPageSchema,
        signal,
        query: { mode, ...filtersToQuery(filters), limit: CHARGEBACKS_PAGE_SIZE, cursor: pageParam },
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
}

export const useChargebackSummary = (mode: Mode, enabled = true) =>
  useQuery({
    queryKey: [...ROOT, 'summary', mode],
    enabled,
    queryFn: ({ signal }) => get('/api/chargebacks/summary', { schema: ChargebackSummarySchema, signal, query: { mode } }),
    refetchInterval: 60_000, // a new chargeback or a decision shows up without a reload
  });

export const useChargeback = (id: string | null) =>
  useQuery({
    queryKey: [...ROOT, 'one', id],
    enabled: !!id,
    queryFn: ({ signal }) => get(`/api/chargebacks/${encodeURIComponent(id!)}`, { schema: ChargebackDetailSchema, signal }),
  });

/** After an answer or a simulation the list, the summary, the detail and every money view are stale (a decision moves the balance). */
export function useInvalidateChargebacks() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [ROOT, ['payments'], ['payment'], ['balances'], ['overview'], ['notifications']].map((k) => qc.invalidateQueries({ queryKey: k })),
    );
}

export function useRespond(id: string) {
  const invalidate = useInvalidateChargebacks();
  return useMutation({
    mutationFn: (body: RespondChargebackRequest) =>
      post(`/api/chargebacks/${encodeURIComponent(id)}/respond`, body, { schema: ChargebackDetailSchema }),
    onSuccess: () => invalidate(),
  });
}

export function useSimulateChargeback(paymentId: string) {
  const invalidate = useInvalidateChargebacks();
  return useMutation({
    mutationFn: (body: { reason: ChargebackReason; amount?: number }) =>
      post(`/api/payments/${encodeURIComponent(paymentId)}/simulate-chargeback`, body, { schema: ChargebackDetailSchema }),
    onSuccess: () => invalidate(),
  });
}
