import { kpiRatios, type KpiReport } from '@cashew/shared';
import { escapeCsvCell } from '../payments/csv';
import { minorToMajor } from '../payments/money';

export { escapeCsvCell, downloadCsv } from '../payments/csv';

export const KPI_CSV_HEADERS = [
  'period_start',
  'currency',
  'gross',
  'fees',
  'net',
  'approved_payments',
  'rejected_payments',
  'approval_rate_percent',
  'refunds',
  'refunded',
  'payouts_requested',
  'payouts_amount',
] as const;

/**
 * The sales series of the report as CSV (one row per day, or per 7-day block in the 12-month view). Amounts are plain decimals in the
 * report currency. Built in the browser from the report that is already on screen, so the API surface stays one endpoint.
 * Cells go through `escapeCsvCell` (formula-injection safe, RFC 4180 quoting). Contains aggregates only, never customer data.
 */
export function seriesToCsv(r: KpiReport): string {
  const rows = r.series.map((s) => {
    const rate = kpiRatios({ ...s, payoutCount: 0, payoutAmount: 0 }).approvalRate;
    return [
      s.date,
      r.currency,
      minorToMajor(s.gross),
      minorToMajor(s.fees),
      minorToMajor(s.gross - s.fees),
      s.approved,
      s.rejected,
      rate === null ? '' : (rate * 100).toFixed(1),
      s.refundCount,
      minorToMajor(s.refundAmount),
      s.payoutCount,
      minorToMajor(s.payoutAmount),
    ];
  });
  return [KPI_CSV_HEADERS as readonly string[], ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n') + '\r\n';
}

export const csvFilename = (r: KpiReport): string => `cashew-kpi-${r.mode}-${r.currency.toLowerCase()}-${r.period.from}_${r.period.to}.csv`;
