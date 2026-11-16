import { KPI_MIN_CUSTOMER_PAYMENTS, safeRatio, type KpiCustomersReport } from '@cashew/shared';
import { BarChart } from '../../../components/charts';
import { formatNumber, money } from '../../../lib/format';
import { formatRate, percentDelta, pointsDelta } from '../format';
import { ChartBlock, SectionCard, Tile } from '../parts';
import { TrendBlock, againstText, percent } from '../reportParts';
import { ReportFrame } from '../ReportFrame';
import { useKpiReport } from '../reportApi';
import { useKpiFilters } from '../useKpiFilters';
import { t, tn } from '../../../i18n';

function CustomersView({ r }: { r: KpiCustomersReport }) {
  const cur = r.meta.currency;
  const tot = r.totals.current;
  const p = r.totals.previous;
  const against = againstText(r.meta);
  const few = tot.payments < KPI_MIN_CUSTOMER_PAYMENTS;
  const repeat = (x: typeof tot) => safeRatio(x.repeat, x.unique);
  const empty = few ? t('Not enough payments with a customer yet to say anything useful. This fills in as more customers pay.') : null;
  return (
    <>
      <p className="kpi-note">{t('Customers are counted, never named: no e-mail address or name appears anywhere in these reports.')}</p>
      <div className="kpi-tiles">
        <Tile
          label={t('Customers')}
          value={formatNumber(tot.unique)}
          delta={p ? percentDelta(tot.unique, p.unique, 'up', against) : undefined}
          caption={t('Distinct paying customers')}
        />
        <Tile
          label={t('New')}
          value={formatNumber(tot.new)}
          delta={p ? percentDelta(tot.new, p.new, 'up', against) : undefined}
          caption={t('First payment in this period')}
        />
        <Tile
          label={t('Returning')}
          value={formatNumber(tot.returning)}
          delta={p ? percentDelta(tot.returning, p.returning, 'up', against) : undefined}
          caption={t('Paid before this period')}
        />
        <Tile
          label={t('Repeat rate')}
          value={formatRate(repeat(tot))}
          delta={p ? pointsDelta(repeat(tot), repeat(p), 'up', against) : undefined}
          caption={t('Paid more than once in the period')}
        />
        <Tile
          label={t('Volume per customer')}
          value={tot.unique > 0 ? money(Math.round(tot.revenue / tot.unique), cur) : '—'}
          caption={t('Average')}
        />
      </div>
      {tot.withoutCustomer > 0 && (
        <p className="kpi-note">
          {tn(
            tot.withoutCustomer,
            '{count} approved payment carries no customer and is not part of these figures.',
            '{count} approved payments carry no customer and are not part of these figures.',
            {
              count: formatNumber(tot.withoutCustomer),
            },
          )}
        </p>
      )}
      <SectionCard
        id="kpi-cus-trend"
        title={t('Customers over time')}
        help={t('Customers who paid in each bucket, and those whose very first payment fell in it.')}
        empty={empty}
      >
        <TrendBlock
          title={t('Active customers')}
          caption={t('Active customers over time')}
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          height={180}
          metric={{ name: t('Active customers'), get: (x) => x.active, format: (n) => formatNumber(Math.round(n)), integer: true }}
          extra={[{ header: t('New customers'), get: (x) => formatNumber(x.new) }]}
        />
        <TrendBlock
          title={t('New customers')}
          caption={t('New customers over time')}
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          height={160}
          metric={{ name: t('New customers'), get: (x) => x.new, format: (n) => formatNumber(Math.round(n)), integer: true }}
        />
      </SectionCard>
      <SectionCard
        id="kpi-cus-freq"
        title={t('How often customers pay')}
        help={t('Customers by number of approved payments in the period.')}
        empty={empty}
      >
        <ChartBlock
          caption={t('Customers by number of payments')}
          columns={[{ header: t('Payments in the period') }, { header: t('Customers'), align: 'right' }]}
          rows={r.frequency.map((f) => [f.key, formatNumber(f.customers)])}
        >
          <BarChart
            data={r.frequency.map((f) => ({ label: f.key, title: `${f.key} payment${f.key === '1' ? '' : 's'}`, value: f.customers }))}
            height={170}
            valueLabel={t('Customers')}
            integer
            formatY={(v) => formatNumber(Math.round(v))}
            ariaLabel={t('Customers by number of payments')}
          />
        </ChartBlock>
      </SectionCard>
      <SectionCard
        id="kpi-cus-conc"
        title={t('Where the volume comes from')}
        help={t('How much of the volume the biggest customers account for.')}
        empty={r.concentration ? null : (empty ?? t('Not enough data yet.'))}
      >
        {r.concentration && (
          <dl className="kpi-funnel">
            <div>
              <dt>{t('Biggest 10 customers')}</dt>
              <dd className="num">{percent(r.concentration.top10)}</dd>
            </div>
            <div>
              <dt>{t('Biggest 10% of customers')}</dt>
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
