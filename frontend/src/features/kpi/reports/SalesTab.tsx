import { KPI_WEEKDAYS_SHORT, type KpiSalesReport } from '@cashew/shared';
import { BarChart } from '../../../components/charts';
import { formatNumber, money } from '../../../lib/format';
import { percentDelta } from '../format';
import { ChartBlock, SectionCard, Tile, share } from '../parts';
import { BreakdownBlock, TrendBlock, againstText, axisMoney, brandName, methodName, type BreakdownRow } from '../reportParts';
import { ReportFrame } from '../ReportFrame';
import { useKpiReport } from '../reportApi';
import { useKpiFilters } from '../useKpiFilters';
import { trimZeros } from '../format';

type Sales = KpiSalesReport['totals']['current'];
const avg = (t: Sales) => (t.approved > 0 ? Math.round(t.gross / t.approved) : null);

function SalesView({ r }: { r: KpiSalesReport }) {
  const cur = r.meta.currency;
  const t = r.totals.current;
  const p = r.totals.previous;
  const against = againstText(r.meta);
  const d = (c: number, pv: number | undefined, better: 'up' | 'down') =>
    p && pv !== undefined ? percentDelta(c, pv, better, against) : undefined;
  const empty = t.approved + t.rejected === 0;
  const fmt = axisMoney(cur);
  const rows = (list: KpiSalesReport['byMethod'], name: (k: string) => string): BreakdownRow[] =>
    list.map((m) => ({
      key: m.key,
      label: name(m.key),
      value: m.gross,
      display: `${money(m.gross, cur)} · ${share(m.gross, t.gross)}`,
      cells: [
        money(m.gross, cur),
        share(m.gross, t.gross),
        m.previous ? percentDelta(m.gross, m.previous.gross, 'up', against).text : '—',
        formatNumber(m.approved),
        formatNumber(m.rejected),
      ],
    }));
  const cols = [
    { header: 'Gross volume', align: 'right' as const },
    { header: 'Share', align: 'right' as const },
    { header: 'vs comparison', align: 'right' as const },
    { header: 'Approved', align: 'right' as const },
    { header: 'Rejected', align: 'right' as const },
  ];
  const edge = (v: number) => trimZeros(money(v, cur));
  const bands = r.ticketBands;
  const dayBars = r.weekdays.map((x) => ({
    label: KPI_WEEKDAYS_SHORT[x.weekday]!,
    value: x.gross,
    extra: [['Approved', formatNumber(x.approved)]] as Array<[string, string]>,
  }));
  const hourBars = r.hours.map((x) => ({
    label: String(x.hour).padStart(2, '0'),
    title: `${String(x.hour).padStart(2, '0')}:00`,
    value: x.gross,
    extra: [['Approved', formatNumber(x.approved)]] as Array<[string, string]>,
  }));

  return (
    <>
      <div className="kpi-tiles">
        <Tile label="Gross volume" value={money(t.gross, cur)} delta={d(t.gross, p?.gross, 'up')} caption="Approved payments" />
        <Tile
          label="Net volume"
          value={money(t.gross - t.fees, cur)}
          delta={d(t.gross - t.fees, p ? p.gross - p.fees : undefined, 'up')}
          caption="After fees"
        />
        <Tile label="Fees" value={money(t.fees, cur)} delta={d(t.fees, p?.fees, 'down')} />
        <Tile label="Approved payments" value={formatNumber(t.approved)} delta={d(t.approved, p?.approved, 'up')} caption="Count" />
        <Tile
          label="Average ticket"
          value={avg(t) === null ? '—' : money(avg(t)!, cur)}
          delta={p && avg(t) !== null && avg(p) !== null ? percentDelta(avg(t)!, avg(p)!, 'up', against) : undefined}
          caption="Per approved payment"
        />
      </div>
      <SectionCard
        id="kpi-sales-trend"
        title="Volume over time"
        help="Approved volume per bucket, with the comparison period drawn dashed behind it."
        empty={empty ? 'No payments match these filters in this period.' : null}
      >
        <TrendBlock
          title="Gross volume"
          caption="Gross volume over time"
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          metric={{ name: 'Gross volume', get: (x) => x.gross, format: fmt }}
          extra={[
            { header: 'Fees', get: (x) => money(x.fees, cur) },
            { header: 'Approved', get: (x) => formatNumber(x.approved) },
            { header: 'Rejected', get: (x) => formatNumber(x.rejected) },
          ]}
        />
        <TrendBlock
          title="Approved payments"
          caption="Approved payments over time"
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          height={170}
          metric={{ name: 'Approved', get: (x) => x.approved, format: (n) => formatNumber(Math.round(n)), integer: true }}
        />
      </SectionCard>
      <SectionCard
        id="kpi-sales-methods"
        title="By payment method and card network"
        help="Where the volume comes from. Shares add up to the gross volume of the period."
        empty={empty ? 'Nothing to split yet.' : null}
      >
        <BreakdownBlock
          title="Payment method"
          caption="Volume by payment method"
          first="Method"
          columns={cols}
          rows={rows(r.byMethod, methodName)}
        />
        <BreakdownBlock
          title="Card network"
          caption="Volume by card network"
          first="Network"
          columns={cols}
          rows={rows(r.byBrand, brandName)}
        />
      </SectionCard>
      <SectionCard
        id="kpi-sales-ticket"
        title="Ticket size"
        help="How the approved payments spread over amount bands."
        empty={t.approved === 0 ? 'No approved payments in this period.' : null}
      >
        <ChartBlock
          caption="Approved payments by amount band"
          columns={[{ header: 'Amount' }, { header: 'Payments', align: 'right' }, { header: 'Volume', align: 'right' }]}
          rows={bands.map((b) => [
            b.to === null ? `${edge(b.from)} and above` : `${edge(b.from)} to ${edge(b.to)}`,
            formatNumber(b.count),
            money(b.gross, cur),
          ])}
        >
          <BarChart
            data={bands.map((b) => ({
              label: b.to === null ? `${edge(b.from)}+` : edge(b.from),
              title: b.to === null ? `${edge(b.from)} and above` : `${edge(b.from)} to ${edge(b.to)}`,
              value: b.count,
              extra: [['Volume', money(b.gross, cur)]] as Array<[string, string]>,
            }))}
            height={190}
            valueLabel="Payments"
            integer
            formatY={(v) => formatNumber(Math.round(v))}
            ariaLabel="Approved payments by amount band"
          />
        </ChartBlock>
      </SectionCard>
      <SectionCard
        id="kpi-sales-when"
        title="Best days and hours"
        help="When approved volume arrives, in your time zone."
        empty={t.approved === 0 ? 'No approved payments in this period.' : null}
      >
        <ChartBlock
          title="By weekday"
          caption="Gross volume by weekday"
          columns={[{ header: 'Weekday' }, { header: 'Gross volume', align: 'right' }, { header: 'Approved', align: 'right' }]}
          rows={r.weekdays.map((x) => [KPI_WEEKDAYS_SHORT[x.weekday]!, money(x.gross, cur), formatNumber(x.approved)])}
        >
          <BarChart data={dayBars} height={170} valueLabel="Gross volume" formatY={fmt} ariaLabel="Gross volume by weekday" />
        </ChartBlock>
        <ChartBlock
          title="By hour of the day"
          caption="Gross volume by hour"
          columns={[{ header: 'Hour' }, { header: 'Gross volume', align: 'right' }, { header: 'Approved', align: 'right' }]}
          rows={r.hours.map((x) => [`${String(x.hour).padStart(2, '0')}:00`, money(x.gross, cur), formatNumber(x.approved)])}
        >
          <BarChart data={hourBars} height={170} valueLabel="Gross volume" formatY={fmt} ariaLabel="Gross volume by hour of the day" />
        </ChartBlock>
      </SectionCard>
    </>
  );
}

export function SalesTab() {
  const { query } = useKpiFilters();
  const q = useKpiReport('sales', query);
  return (
    <ReportFrame topic="sales" query={query} q={q}>
      {(r) => <SalesView r={r} />}
    </ReportFrame>
  );
}
