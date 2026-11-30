import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  type DashboardCreateSessionRequestSchema,
  PaymentPageSchema,
  PaymentSessionSchema,
  PaymentSchema,
  type CreateTestPaymentRequest,
  type Mode,
  type PaymentDto,
} from '@cashew/shared';
import { get, post } from '../../lib/api';
import { filtersKey, filtersToQuery, type PaymentFilters } from './filters';

export const PAYMENTS_PAGE_SIZE = 25;
/** The most payments one CSV export contains (newest first). */
export const PAYMENTS_EXPORT_MAX = 5000;
const EXPORT_PAGE_SIZE = 100;

/**
 * Payments of the header's mode, narrowed by the filters. Changing a filter starts again from the first page; the rows of the previous
 * result stay on screen until the new ones arrive (no flash of an empty table), and a superseded request is cancelled.
 */
export function usePaymentsList(mode: Mode, filters: PaymentFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['payments', mode, filtersKey(filters)],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      get('/api/payments', {
        schema: PaymentPageSchema,
        signal,
        query: { mode, ...filtersToQuery(filters), includeTotal: true, limit: PAYMENTS_PAGE_SIZE, cursor: pageParam },
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Every payment matching the filters, page by page, up to `max` (newest first). `capped` is true when more existed. */
export async function fetchPaymentsForExport(
  mode: Mode,
  filters: PaymentFilters,
  opts: { max?: number; signal?: AbortSignal; onProgress?: (count: number) => void } = {},
): Promise<{ rows: PaymentDto[]; capped: boolean }> {
  const max = opts.max ?? PAYMENTS_EXPORT_MAX;
  const rows: PaymentDto[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await get('/api/payments', {
      schema: PaymentPageSchema,
      ...(opts.signal ? { signal: opts.signal } : {}),
      query: { mode, ...filtersToQuery(filters), limit: EXPORT_PAGE_SIZE, cursor },
    });
    rows.push(...page.data);
    opts.onProgress?.(Math.min(rows.length, max));
    if (!page.nextCursor) return { rows, capped: false };
    if (rows.length >= max) return { rows: rows.slice(0, max), capped: true };
    cursor = page.nextCursor;
  }
}

export function usePayment(id: string | null, placeholder?: PaymentDto) {
  return useQuery({
    queryKey: ['payment', id],
    enabled: !!id,
    queryFn: () => get(`/api/payments/${encodeURIComponent(id!)}`, { schema: PaymentSchema }),
    // A Pix refund is confirmed by the bank a few minutes later: the open details keep asking until it is.
    refetchInterval: (q) => (q.state.data?.pixStatus === 'refund_requested' ? 10_000 : false),
    ...(placeholder ? { placeholderData: placeholder } : {}),
  });
}

/** After any money-moving mutation every money view is stale. */
export function useInvalidateMoney() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      ['payments', 'payment', 'overview', 'balances', 'reserves', 'payouts', 'kpi'].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
}

export function useCreateTestPayment() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: (body: CreateTestPaymentRequest) => post('/api/payments/test', body, { schema: PaymentSchema }),
    onSuccess: () => invalidate(),
  });
}

/** Creates a checkout link (a session, not a payment: the payment appears once the customer pays) for the current mode. */
export function useCreatePaymentSession() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: (body: z.input<typeof DashboardCreateSessionRequestSchema>) =>
      post('/api/payment-sessions', body, { schema: PaymentSessionSchema }),
    onSuccess: () => invalidate(),
  });
}

export function useRefundPayment() {
  const invalidate = useInvalidateMoney();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => post(`/api/payments/${encodeURIComponent(id)}/refund`, {}, { schema: PaymentSchema }),
    onSuccess: (p) => {
      qc.setQueryData(['payment', p.id], p);
      return invalidate();
    },
  });
}
