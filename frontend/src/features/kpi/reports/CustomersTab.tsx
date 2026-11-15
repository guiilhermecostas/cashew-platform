import { KPI_MIN_CUSTOMER_PAYMENTS, safeRatio, type KpiCustomersReport } from '@cashew/shared';
import { BarChart } from '../../../components/charts';
import { formatNumber, money } from '../../../lib/format';
import { formatRate, percentDelta, pointsDelta } from '../format';
import { ChartBlock, SectionCard, Tile } from '../parts';
import { TrendBlock, againstText, percent } from '../reportParts';
import { ReportFrame } from '../ReportFrame';
import { useKpiReport } from '../reportApi';
import { useKpiFilters } from '../useKpiFilters';

function CustomersView({ r }: { r: KpiCustomersReport }) {
  const cur = r.meta.currency;
  const t = r.totals.current;
  const p = r.totals.previous;
  const against = againstText(r.meta);
  const few = t.payments < KPI_MIN_CUSTOMER_PAYMENTS;
  const repeat = (x: typeof t) => safeRatio(x.repeat, x.unique);
  const empty = few ? 'Not enough payments with a customer yet to say anything useful. This fills in as more customers pay.' : null;
  return (
    <>
      <p className="kpi-note">Customers are counted, never named: no e-mail address or name appears anywhere in these reports.</p>
      <div className="kpi-tiles">
        <Tile
          label="Customers"
          value={formatNumber(t.unique)}
          delta={p ? percentDelta(t.unique, p.unique, 'up', against) : undefined}
          caption="Distinct paying customers"
        />
        <Tile
          label="New"
          value={formatNumber(t.new)}
          delta={p ? percentDelta(t.new, p.new, 'up', against) : undefined}
          caption="First payment in this period"
        />
        <Tile
          label="Returning"
          value={formatNumber(t.returning)}
          delta={p ? percentDelta(t.returning, p.returning, 'up', against) : undefined}
          caption="Paid before this period"
        />
        <Tile
          label="Repeat rate"
          value={formatRate(repeat(t))}
          delta={p ? pointsDelta(repeat(t), repeat(p), 'up', against) : undefined}
          caption="Paid more than once in the period"
        />
        <Tile label="Volume per customer" value={t.unique > 0 ? money(Math.round(t.revenue / t.unique), cur) : '—'} caption="Average" />
      </div>
      {t.withoutCustomer > 0 && (
        <p className="kpi-note">{formatNumber(t.withoutCustomer)} approved payments carry no customer and are not part of these figures.</p>
      )}
      <SectionCard
        id="kpi-cus-trend"
        title="Customers over time"
        help="Customers who paid in each bucket, and those whose very first payment fell in it."
        empty={empty}
      >
        <TrendBlock
          title="Active customers"
          caption="Active customers over time"
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          height={180}
          metric={{ name: 'Active customers', get: (x) => x.active, format: (n) => formatNumber(Math.round(n)), integer: true }}
          extra={[{ header: 'New customers', get: (x) => formatNumber(x.new) }]}
        />
        <TrendBlock
          title="New customers"
          caption="New customers over time"
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          height={160}
          metric={{ name: 'New customers', get: (x) => x.new, format: (n) => formatNumber(Math.round(n)), integer: true }}
        />
      </SectionCard>
      <SectionCard
        id="kpi-cus-freq"
        title="How often customers pay"
        help="Customers by number of approved payments in the period."
        empty={empty}
      >
        <ChartBlock
          caption="Customers by number of payments"
          columns={[{ header: 'Payments in the period' }, { header: 'Customers', align: 'right' }]}
          rows={r.frequency.map((f) => [f.key, formatNumber(f.customers)])}
        >
          <BarChart
            data={r.frequency.map((f) => ({ label: f.key, title: `${f.key} payment${f.key === '1' ? '' : 's'}`, value: f.customers }))}
            height={170}
            valueLabel="Customers"
            integer
            formatY={(v) => formatNumber(Math.round(v))}
            ariaLabel="Customers by number of payments"
          />
        </ChartBlock>
      </SectionCard>
      <SectionCard
        id="kpi-cus-conc"
        title="Where the volume comes from"
        help="How much of the volume the biggest customers account for."
        empty={r.concentration ? null : (empty ?? 'Not enough data yet.')}
      >
        {r.concentration && (
          <dl className="kpi-funnel">
            <div>
              <dt>Biggest 10 customers</dt>
              <dd className="num">{percent(r.concentration.top10)}</dd>
            </div>
            <div>
              <dt>Biggest 10% of customers</dt>
              <dd className="num">{percent(r.concentration.topTenPercent)}</dd>
            </div>
          </dl>
        )}
      </SectionCard>
    </>
  );
}

export function CustomersTab() {
  const { query } = useKpiFilters();
  const q = useKpiReport('customers', query);
  return (
    <ReportFrame topic="customers" query={query} q={q}>
      {(r) => <CustomersView r={r} />}
    </ReportFrame>
  );
}
