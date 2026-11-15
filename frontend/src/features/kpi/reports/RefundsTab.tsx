import { KPI_REFUND_BAND_HOURS, safeRatio, type KpiRefundsReport } from '@cashew/shared';
import { BarChart } from '../../../components/charts';
import { formatNumber, money } from '../../../lib/format';
import { formatDuration, formatRate, percentDelta, pointsDelta } from '../format';
import { ChartBlock, SectionCard, Tile, share } from '../parts';
import { BreakdownBlock, TrendBlock, againstText, axisMoney, brandName, methodName, type BreakdownRow } from '../reportParts';
import { ReportFrame } from '../ReportFrame';
import { useKpiReport } from '../reportApi';
import { useKpiFilters } from '../useKpiFilters';

const bandLabel = (i: number): string => {
  const h = KPI_REFUND_BAND_HOURS;
  const name = (x: number) => (x < 24 ? `${x} hour${x === 1 ? '' : 's'}` : `${x / 24} day${x === 24 ? '' : 's'}`);
  return i < h.length ? `Under ${name(h[i]!)}` : `${name(h.at(-1)!)} or more`;
};

function RefundsView({ r }: { r: KpiRefundsReport }) {
  const cur = r.meta.currency;
  const t = r.totals.current;
  const p = r.totals.previous;
  const against = againstText(r.meta);
  const rateOf = (x: typeof t) => safeRatio(x.amount, x.gross);
  const rows = (list: KpiRefundsReport['byMethod'], name: (k: string) => string): BreakdownRow[] =>
    list.map((m) => ({
      key: m.key,
      label: name(m.key),
      value: m.amount,
      display: `${money(m.amount, cur)} · ${share(m.amount, t.amount)}`,
      cells: [formatNumber(m.count), money(m.amount, cur), share(m.amount, t.amount)],
    }));
  const cols = [
    { header: 'Refunds', align: 'right' as const },
    { header: 'Amount', align: 'right' as const },
    { header: 'Share', align: 'right' as const },
  ];
  return (
    <>
      <div className="kpi-tiles">
        <Tile
          label="Refunded amount"
          value={money(t.amount, cur)}
          delta={p ? percentDelta(t.amount, p.amount, 'down', against) : undefined}
          caption="Returned to customers"
        />
        <Tile
          label="Refunds"
          value={formatNumber(t.count)}
          delta={p ? percentDelta(t.count, p.count, 'down', against) : undefined}
          caption="Count"
        />
        <Tile
          label="Refund rate"
          value={formatRate(rateOf(t))}
          delta={p ? pointsDelta(rateOf(t), rateOf(p), 'down', against) : undefined}
          caption="Of gross volume"
        />
        <Tile
          label="Full / partial"
          value={`${formatNumber(t.full)} / ${formatNumber(t.partial)}`}
          caption="Refunds of payments now fully refunded / the rest"
        />
        <Tile label="Time to refund" value={formatDuration(t.averageHoursToRefund)} caption="Average, after the payment" />
      </div>
      <SectionCard
        id="kpi-ref-trend"
        title="Refunds over time"
        help="Counted on the day the refund was issued."
        empty={t.count === 0 && (p?.count ?? 0) === 0 ? 'No refunds in this period.' : null}
      >
        <TrendBlock
          title="Refunded amount"
          caption="Refunded amount over time"
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          metric={{ name: 'Refunded', get: (x) => x.amount, format: axisMoney(cur) }}
          extra={[{ header: 'Refunds', get: (x) => formatNumber(x.count) }]}
          height={190}
        />
      </SectionCard>
      <SectionCard
        id="kpi-ref-time"
        title="How fast refunds happen"
        help="Time between the payment and its refund."
        empty={t.count === 0 ? 'No refunds in this period.' : null}
      >
        <ChartBlock
          caption="Refunds by time since the payment"
          columns={[{ header: 'Time since payment' }, { header: 'Refunds', align: 'right' }]}
          rows={r.timeToRefund.map((b, i) => [bandLabel(i), formatNumber(b.count)])}
        >
          <BarChart
            data={r.timeToRefund.map((b, i) => ({
              label: bandLabel(i).replace('Under ', '<').replace(' or more', '+'),
              title: bandLabel(i),
              value: b.count,
            }))}
            height={180}
            valueLabel="Refunds"
            integer
            formatY={(v) => formatNumber(Math.round(v))}
            ariaLabel="Refunds by time since the payment"
          />
        </ChartBlock>
      </SectionCard>
      <SectionCard
        id="kpi-ref-split"
        title="By method and card network"
        help="Method and network of the payment that was refunded."
        empty={t.count === 0 ? 'No refunds in this period.' : null}
      >
        <BreakdownBlock
          title="Payment method"
          caption="Refunds by payment method"
          first="Method"
          columns={cols}
          rows={rows(r.byMethod, methodName)}
        />
        <BreakdownBlock
          title="Card network"
          caption="Refunds by card network"
          first="Network"
          columns={cols}
          rows={rows(r.byBrand, brandName)}
        />
      </SectionCard>
    </>
  );
}

export function RefundsTab() {
  const { query } = useKpiFilters();
  const q = useKpiReport('refunds', query);
  return (
    <ReportFrame topic="refunds" query={query} q={q}>
      {(r) => <RefundsView r={r} />}
    </ReportFrame>
  );
}
