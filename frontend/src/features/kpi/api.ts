import { useQuery } from '@tanstack/react-query';
import { KpiReportSchema, type Currency, type KpiDays, type Mode } from '@cashew/shared';
import { get } from '../../lib/api';

/** Query-key prefix: invalidated together with the other money views after a payment, refund or payout. */
export const KPI_KEY = 'kpi';

/**
 * The KPI report for the header's mode, a period, a currency and the viewer's time zone. The previous report stays on screen while
 * a new one loads (no flash when switching period); the data is refreshed once a minute while the tab is visible.
 */
export function useKpi(mode: Mode, days: KpiDays, currency: Currency, tz: string) {
  return useQuery({
    queryKey: [KPI_KEY, mode, days, currency, tz],
    queryFn: ({ signal }) => get('/api/kpi', { schema: KpiReportSchema, query: { mode, days, currency, tz }, signal }),
    placeholderData: (prev) => prev,
    refetchInterval: 60_000,
  });
}
