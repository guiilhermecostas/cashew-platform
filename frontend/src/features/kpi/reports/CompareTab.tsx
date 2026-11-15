import {
  KPI_COMPARE_DIMENSIONS,
  KPI_COMPARE_METRICS,
  KPI_METRIC_BETTER,
  KPI_METRIC_KIND,
  KPI_WEEKDAYS_SHORT,
  kpiDelta,
  type KpiCompareDimension,
  type KpiCompareMetric,
  type KpiCompareReport,
} from '@cashew/shared';
import { Select } from '../../../components/ui';
import { formatNumber, money } from '../../../lib/format';
import { percentDelta, pointsDelta } from '../format';
import { DeltaChip, SectionCard, Tile } from '../parts';
import { BreakdownBlock, TrendBlock, againstText, brandName, bucketTitle, methodName, percent, type BreakdownRow } from '../reportParts';
import { ReportFrame } from '../ReportFrame';
import { useKpiReport } from '../reportApi';
import { useKpiFilters } from '../useKpiFilters';

export const METRIC_LABEL: Record<KpiCompareMetric, string> = {
  gross: 'Gross volume',
  net: 'Net volume',
  fees: 'Fees',
  approved: 'Approved payments',
  rejected: 'Rejected payments',
  approval_rate: 'Approval rate',
  average_ticket: 'Average ticket',
  refund_amount: 'Refunded amount',
  refund_count: 'Refunds',
  refund_rate: 'Refund rate',
};
export const DIMENSION_LABEL: Record<KpiCompareDimension, string> = {
  total: 'Total',
  time: 'Over time',
  method: 'Payment method',
  brand: 'Card network',
  weekday: 'Weekday',
  hour: 'Hour of the day',
};

function CompareView({ r }: { r: KpiCompareReport }) {
  const cur = r.meta.currency;
  const kind = KPI_METRIC_KIND[r.metric];
  const better = KPI_METRIC_BETTER[r.metric];
  const against = againstText(r.meta);
  const fmt = (v: number | null): string =>
    v === null ? '—' : kind === 'money' ? money(Math.round(v), cur) : kind === 'rate' ? percent(v) : formatNumber(Math.round(v));
  const label = (key: string): string =>
    r.dimension === 'weekday'
      ? KPI_WEEKDAYS_SHORT[Number(key)]!
      : r.dimension === 'hour'
        ? `${key.padStart(2, '0')}:00`
        : r.dimension === 'method'
          ? methodName(key)
          : r.dimension === 'brand'
            ? brandName(key)
            : key === 'all'
              ? 'All'
              : key;
  const change = (a: number | null, b: number | null) => {
    if (b === null || a === null) return { chip: undefined, text: '—', pct: '—' };
    const chip = kind === 'rate' ? pointsDelta(a, b, better, against) : percentDelta(a, b, better, against);
    const d = kpiDelta(a, b);
    const abs =
      kind === 'rate'
        ? `${(d.abs * 100).toFixed(1)} pts`
        : kind === 'money'
          ? money(Math.round(d.abs), cur, { signed: true })
          : `${d.abs > 0 ? '+' : ''}${formatNumber(Math.round(d.abs))}`;
    return { chip, text: abs, pct: kind === 'rate' ? '—' : d.pct === null ? '—' : `${d.pct > 0 ? '+' : ''}${d.pct.toFixed(1)}%` };
  };
  const total = change(r.totals.a, r.totals.b);
  const hasB = r.meta.comparison !== null;
  const rows: BreakdownRow[] = r.rows.map((x) => {
    const c = change(x.a, x.b);
    return {
      key: x.key,
      label: label(x.key),
      value: Math.max(0, x.a ?? 0),
      display: fmt(x.a),
      cells: [fmt(x.a), ...(hasB ? [fmt(x.b), c.text, c.pct] : [])],
    };
  });
  const cols = [
    { header: 'Period', align: 'right' as const },
    ...(hasB
      ? [
          { header: 'Comparison', align: 'right' as const },
          { header: 'Change', align: 'right' as const },
          { header: 'Change %', align: 'right' as const },
        ]
      : []),
  ];
  return (
    <>
      <div className="kpi-tiles">
        <Tile label={METRIC_LABEL[r.metric]} value={fmt(r.totals.a)} delta={total.chip} caption="This period" />
        {hasB && <Tile label="Comparison" value={fmt(r.totals.b)} caption="The other period" />}
        {hasB && total.chip && <Tile label="Change" value={total.text} caption={<DeltaChip delta={total.chip} />} />}
      </div>
      {r.dimension === 'time' ? (
        <SectionCard
          id="kpi-cmp-time"
          title={`${METRIC_LABEL[r.metric]} over time`}
          help="The two periods matched bucket by bucket: the first day of one with the first day of the other."
        >
          <TrendBlock
            title={METRIC_LABEL[r.metric]}
            caption={`${METRIC_LABEL[r.metric]} over time`}
            meta={r.meta}
            current={r.rows.map((x) => ({ date: x.key, v: x.a }))}
            compare={hasB ? r.rows.map((x) => ({ date: x.keyB ?? x.key, v: x.b })) : null}
            metric={{ name: METRIC_LABEL[r.metric], get: (x) => x.v, format: (n) => fmt(n) }}
            height={220}
          />
        </SectionCard>
      ) : (
        <SectionCard
          id="kpi-cmp-table"
          title={`${METRIC_LABEL[r.metric]} by ${DIMENSION_LABEL[r.dimension].toLowerCase()}`}
          help="Period against comparison, one row per value."
          empty={rows.length === 0 ? 'Nothing to compare yet.' : null}
        >
          <BreakdownBlock
            title={DIMENSION_LABEL[r.dimension]}
            caption={`${METRIC_LABEL[r.metric]} by ${DIMENSION_LABEL[r.dimension].toLowerCase()}`}
            first={DIMENSION_LABEL[r.dimension]}
            columns={cols}
            rows={rows}
          />
        </SectionCard>
      )}
      {r.dimension === 'time' && r.rows.length > 0 && (
        <p className="kpi-note">First bucket: {bucketTitle(r.meta.bucket, r.rows[0]!.key)}.</p>
      )}
    </>
  );
}

/** The report builder: pick a metric and a dimension, then read the period against its comparison. */
export function CompareTab() {
  const { query, filters, update } = useKpiFilters(true);
  const q = useKpiReport('compare', query);
  return (
    <>
      <section className="card kpi-filters" aria-label="Report builder">
        <div className="kpi-filter-row">
          <Select
            label="Metric"
            value={filters.metric}
            onChange={(e) => update({ metric: e.target.value as KpiCompareMetric })}
            options={KPI_COMPARE_METRICS.map((m) => ({ value: m, label: METRIC_LABEL[m] }))}
          />
          <Select
            label="Break down by"
            value={filters.dimension}
            onChange={(e) => update({ dimension: e.target.value as KpiCompareDimension })}
            options={KPI_COMPARE_DIMENSIONS.map((d) => ({ value: d, label: DIMENSION_LABEL[d] }))}
          />
        </div>
      </section>
      <ReportFrame topic="compare" query={query} q={q}>
        {(r) => <CompareView r={r} />}
      </ReportFrame>
    </>
  );
}
