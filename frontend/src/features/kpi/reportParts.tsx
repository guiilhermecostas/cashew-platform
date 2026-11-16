import type { ReactNode } from 'react';
import {
  PAYOUT_NETWORK_META,
  type KpiBucketSize,
  type KpiReportMeta,
  type PayoutNetwork,
  type PaymentMethod,
  type Currency,
} from '@cashew/shared';
import { ChartLegend, HBars, LineChart } from '../../components/charts';
import { dateFormatter, formatNumber, humanize, money, numberFormatter } from '../../lib/format';
import { METHOD_LABEL } from '../payments/meta';
import { dayLong, dayMs, dayShort, formatRate, trimZeros, type Better } from './format';
import { BRAND_LABEL } from './filters';
import { ChartBlock, type TableColumn } from './parts';
import { t } from '../../i18n';

/** Pieces shared by the topic reports of the KPI page. */
export const methodName = (k: string): string => METHOD_LABEL[k as PaymentMethod] ?? humanize(k);
export const brandName = (k: string): string => (k in BRAND_LABEL ? BRAND_LABEL[k as keyof typeof BRAND_LABEL] : humanize(k));
export const networkName = (n: string): string =>
  n === 'other' ? t('Other / not recorded') : (PAYOUT_NETWORK_META[n as PayoutNetwork]?.label ?? humanize(n));
/** USDT amounts are stored in cents like everything else: 9950 → "99.50 USDT". */
export const usdt = (cents: number): string =>
  `${numberFormatter({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)} USDT`;
export const percent = (r: number | null, digits = 1): string => formatRate(r, digits);
export const axisMoney = (cur: Currency) => (v: number) => trimZeros(money(Math.round(v), cur, { compact: true }));
export { formatNumber, money };

const monthLabel = (key: string): string => dateFormatter({ month: 'short', year: 'numeric', timeZone: 'UTC' }).format(dayMs(key));
/** A bucket's label: the day, the week's Monday, or the month. */
export const bucketLabel = (size: KpiBucketSize, date: string): string => (size === 'month' ? monthLabel(date) : dayShort(date));
export const bucketTitle = (size: KpiBucketSize, date: string): string =>
  size === 'week' ? t('Week of {date}', { date: dayLong(date) }) : size === 'month' ? monthLabel(date) : dayLong(date);
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** "16 Feb – 1 Mar 2026" for a period. */
export const periodText = (p: { from: string; to: string }): string => `${dayLong(p.from)} – ${dayLong(p.to)}`;
/** The words a screen reader hears after a delta: "vs 16 Feb – 1 Mar". */
export const againstText = (meta: KpiReportMeta): string =>
  meta.comparison ? periodText(meta.comparison.period) : t('the previous period');

interface TrendPoint {
  date: string;
}
export interface TrendMetric<P> {
  name: string;
  /** null = nothing to show for this bucket (a rate without any attempt). */
  get: (p: P) => number | null;
  format: (n: number) => string;
  /** Axis and chart value are whole numbers (counts). */
  integer?: boolean;
}

/**
 * One metric over time, the period against its comparison (the comparison is drawn dashed and matched bucket by bucket: the 3rd day of one
 * window with the 3rd day of the other), with the table alternative that always accompanies a chart. `extra` adds columns from the period's points.
 */
export function TrendBlock<P extends TrendPoint>({
  title,
  caption,
  meta,
  current,
  compare,
  metric,
  extra = [],
  height = 220,
}: {
  title: string;
  caption: string;
  meta: KpiReportMeta;
  current: P[];
  compare: P[] | null;
  metric: TrendMetric<P>;
  extra?: Array<{ header: string; get: (p: P) => string }>;
  height?: number;
}) {
  const size = meta.bucket;
  const series = [
    { name: metric.name, values: current.map(metric.get), area: true },
    ...(compare
      ? [
          {
            name: t('{name} (comparison)', { name: metric.name }),
            values: current.map((_, i) => (compare[i] ? metric.get(compare[i]!) : null)),
            dashed: true,
          },
        ]
      : []),
  ];
  const columns: TableColumn[] = [
    { header: size === 'day' ? t('Day') : size === 'week' ? t('Week starting') : t('Month') },
    { header: metric.name, align: 'right' },
    ...(compare
      ? [
          { header: t('Comparison period'), align: 'right' as const },
          { header: t('{name} (comparison)', { name: metric.name }), align: 'right' as const },
        ]
      : []),
    ...extra.map((e) => ({ header: e.header, align: 'right' as const })),
  ];
  const show = (v: number | null) => (v === null ? '—' : metric.format(v));
  const rows = current.map((p, i) => [
    bucketTitle(size, p.date),
    show(metric.get(p)),
    ...(compare ? [compare[i] ? bucketTitle(size, compare[i]!.date) : '—', compare[i] ? show(metric.get(compare[i]!)) : '—'] : []),
    ...extra.map((e) => e.get(p)),
  ]);
  return (
    <ChartBlock title={title} caption={caption} columns={columns} rows={rows}>
      <LineChart
        x={current.map((p) => dayMs(p.date))}
        height={height}
        series={series}
        integer={metric.integer ?? false}
        formatY={metric.format}
        formatX={(t) => bucketLabel(size, isoDay(t))}
        formatTitle={(t) => bucketTitle(size, isoDay(t))}
        ariaLabel={
          meta.comparison
            ? t('{caption}, {period}, compared with {comparison}.', {
                caption,
                period: periodText(meta.period),
                comparison: periodText(meta.comparison.period),
              })
            : t('{caption}, {period}.', { caption, period: periodText(meta.period) })
        }
      />
      {compare && <ChartLegend series={series} />}
    </ChartBlock>
  );
}

export interface BreakdownRow {
  key: string;
  label: string;
  /** What the bar measures. */
  value: number;
  display: string;
  /** Cells after the label in the table. */
  cells: ReactNode[];
}
/** A "by method / by network / by reason" list: proportional bars, with the full table behind "View as table". */
export function BreakdownBlock({
  title,
  caption,
  columns,
  rows,
  first,
}: {
  title: string;
  caption: string;
  first: string;
  columns: TableColumn[];
  rows: BreakdownRow[];
}) {
  if (rows.length === 0) return null;
  return (
    <ChartBlock title={title} caption={caption} columns={[{ header: first }, ...columns]} rows={rows.map((r) => [r.label, ...r.cells])}>
      <HBars rows={rows.map((r) => ({ label: r.label, value: r.value, display: r.display }))} ariaLabel={caption} />
    </ChartBlock>
  );
}

/** Direction of improvement of the metrics the tiles show (a refund going up is bad). */
export type { Better };
