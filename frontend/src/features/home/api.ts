import { useQuery } from '@tanstack/react-query';
import { OverviewSchema, type Mode } from '@cashew/shared';
import { get } from '../../lib/api';

export type Days = 7 | 30 | 90;

export function useOverview(mode: Mode, days: Days) {
  return useQuery({
    queryKey: ['overview', mode, days],
    queryFn: () => get('/api/overview', { schema: OverviewSchema, query: { mode, days } }),
    placeholderData: (prev) => prev,
    refetchInterval: 60_000,
  });
}
