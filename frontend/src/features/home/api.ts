import { useQuery } from '@tanstack/react-query';
import { OverviewSchema, type Mode } from '@cashew/shared';
import { get } from '../../lib/api';

export type Days = 7 | 30 | 90;

/** `enabled` false = the person's role does not include payments: nothing is requested (no refused call, no payment data fetched). */
export function useOverview(mode: Mode, days: Days, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['overview', mode, days],
    queryFn: () => get('/api/overview', { schema: OverviewSchema, query: { mode, days } }),
    placeholderData: (prev) => prev,
    refetchInterval: 60_000,
  });
}
