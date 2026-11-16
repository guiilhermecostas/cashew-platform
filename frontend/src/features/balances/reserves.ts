import { useQuery } from '@tanstack/react-query';
import { RetainedSummarySchema, type Currency, type Mode } from '@cashew/shared';
import { get } from '../../lib/api';

/**
 * What the merchant is told about the rolling reserve (ADR-0030): ONLY the total held back from live sales, per currency. Nothing is requested in test
 * mode (the reserve exists for live sales only) or when the person's role does not include balances; the answer is empty when nothing is held.
 */
export const retainedKey = ['reserves', 'retained'] as const;

export function useRetained(mode: Mode, enabled = true) {
  return useQuery({
    enabled: enabled && mode === 'live',
    queryKey: retainedKey,
    queryFn: () => get('/api/reserves/summary', { schema: RetainedSummarySchema }),
    select: (r) => new Map<Currency, number>(r.data.filter((x) => x.retained > 0).map((x) => [x.currency, x.retained])),
  });
}
