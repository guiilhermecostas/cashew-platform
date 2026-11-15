import { useQuery } from '@tanstack/react-query';
import type { ZodType, ZodTypeDef, z } from 'zod';
import { KPI_REPORT_SCHEMAS, type KpiReportTopic } from '@cashew/shared';
import { get } from '../../lib/api';
import { KPI_KEY } from './api';

export type ReportOf<T extends KpiReportTopic> = z.infer<(typeof KPI_REPORT_SCHEMAS)[T]>;

/**
 * One KPI report (a topic of the KPI page) for a set of filters. The previous answer stays on screen while a new one loads (no flash when a
 * filter changes). The query key carries every filter and the key prefix is the one the other money views invalidate after a payment.
 */
export function useKpiReport<T extends KpiReportTopic>(topic: T, query: Record<string, string>) {
  return useQuery({
    queryKey: [KPI_KEY, 'report', topic, query],
    queryFn: ({ signal }) =>
      get<ReportOf<T>>(`/api/kpi/${topic}`, {
        schema: KPI_REPORT_SCHEMAS[topic] as unknown as ZodType<ReportOf<T>, ZodTypeDef, unknown>,
        query,
        signal,
      }),
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });
}

/** Link of the CSV export of a report: the same filters, served by the API as an attachment (the session cookie goes along, same origin). */
export function csvHref(topic: KpiReportTopic, query: Record<string, string>): string {
  const p = new URLSearchParams({ ...query, format: 'csv' });
  return `/api/kpi/${topic}?${p.toString()}`;
}
