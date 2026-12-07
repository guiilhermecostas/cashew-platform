import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { PixChargePageSchema, type Mode } from '@cashew/shared';
import { get } from '../../lib/api';
import { PAYMENTS_PAGE_SIZE } from './api';
import { filtersKey, type PaymentFilters } from './filters';
import { pixFiltersToQuery } from './pixFilters';

/**
 * Pix charges of the header's mode in any state (the dashboard's Pix list). Pending and expired charges are not payments: they are shown here and counted
 * nowhere. Same behaviour as the payments list (a filter starts again from the first page, the old rows stay until the new ones arrive).
 */
export function usePixChargesList(mode: Mode, filters: PaymentFilters, enabled = true, pollMs: number | false = false) {
  return useInfiniteQuery({
    queryKey: ['payments', 'pix-charges', mode, filtersKey(filters)],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      get('/api/pix-charges', {
        schema: PixChargePageSchema,
        signal,
        query: { mode, ...pixFiltersToQuery(filters), limit: PAYMENTS_PAGE_SIZE, cursor: pageParam },
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled,
    refetchInterval: pollMs, // a code waiting to be paid: the list keeps asking (it pauses while the tab is hidden)
  });
}
