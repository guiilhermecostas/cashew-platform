import { type KpiSalesReport } from '@cashew/shared';
import { BarChart } from '../../../components/charts';
import { formatNumber, money } from '../../../lib/format';
import { percentDelta } from '../format';
import { ChartBlock, SectionCard, Tile, share } from '../parts';
import { BreakdownBlock, TrendBlock, againstText, axisMoney, brandName, methodName, type BreakdownRow } from '../reportParts';
import { ReportFrame } from '../ReportFrame';
import { useKpiReport } from '../reportApi';
import { useKpiFilters } from '../useKpiFilters';
import { trimZeros } from '../format';
import { t, tc } from '../../../i18n';
import { weekdayShort } from '../sharedTexts';

type Sales = KpiSalesReport['totals']['current'];
const avg = (tot: Sales) => (tot.approved > 0 ? Math.round(tot.gross / tot.approved) : null);

function SalesView({ r }: { r: KpiSalesReport }) {
  const cur = r.meta.currency;
  const tot = r.totals.current;
  const p = r.totals.previous;
  const against = againstText(r.meta);
  const d = (c: number, pv: number | undefined, better: 'up' | 'down') =>
    p && pv !== undefined ? percentDelta(c, pv, better, against) : undefined;
  const empty = tot.approved + tot.rejected === 0;
  const fmt = axisMoney(cur);
  const rows = (list: KpiSalesReport['byMethod'], name: (k: string) => string): BreakdownRow[] =>
    list.map((m) => ({
      key: m.key,
      label: name(m.key),
      value: m.gross,
      display: `${money(m.gross, cur)} · ${share(m.gross, tot.gross)}`,
      cells: [
        money(m.gross, cur),
        share(m.gross, tot.gross),
        m.previous ? percentDelta(m.gross, m.previous.gross, 'up', against).text : '—',
        formatNumber(m.approved),
        formatNumber(m.rejected),
      ],
    }));
  const cols = [
    { header: t('Gross volume'), align: 'right' as const },
    { header: t('Share'), align: 'right' as const },
    { header: t('vs comparison'), align: 'right' as const },
    { header: tc('count', 'Approved'), align: 'right' as const },
    { header: tc('count', 'Rejected'), align: 'right' as const },
  ];
  const edge = (v: number) => trimZeros(money(v, cur));
  const bands = r.ticketBands;
  const dayBars = r.weekdays.map((x) => ({
    label: weekdayShort(x.weekday),
    value: x.gross,
    extra: [[tc('count', 'Approved'), formatNumber(x.approved)]] as Array<[string, string]>,
  }));
  const hourBars = r.hours.map((x) => ({
    label: String(x.hour).padStart(2, '0'),
    title: `${String(x.hour).padStart(2, '0')}:00`,
    value: x.gross,
    extra: [[tc('count', 'Approved'), formatNumber(x.approved)]] as Array<[string, string]>,
  }));

  return (
    <>
      <div className="kpi-tiles">
        <Tile
          label={t('Gross volume')}
          value={money(tot.gross, cur)}
          delta={d(tot.gross, p?.gross, 'up')}
          caption={t('Approved payments')}
        />
        <Tile
          label={t('Net volume')}
          value={money(tot.gross - tot.fees, cur)}
          delta={d(tot.gross - tot.fees, p ? p.gross - p.fees : undefined, 'up')}
          caption={t('After fees')}
        />
        <Tile label={t('Fees')} value={money(tot.fees, cur)} delta={d(tot.fees, p?.fees, 'down')} />
        <Tile
          label={t('Approved payments')}
          value={formatNumber(tot.approved)}
          delta={d(tot.approved, p?.approved, 'up')}
          caption={t('Count')}
        />
        <Tile
          label={t('Average ticket')}
          value={avg(tot) === null ? '—' : money(avg(tot)!, cur)}
          delta={p && avg(tot) !== null && avg(p) !== null ? percentDelta(avg(tot)!, avg(p)!, 'up', against) : undefined}
          caption={t('Per approved payment')}
        />
      </div>
      <SectionCard
        id="kpi-sales-trend"
        title={t('Volume over time')}
        help={t('Approved volume per bucket, with the comparison period drawn dashed behind it.')}
        empty={empty ? t('No payments match these filters in this period.') : null}
      >
        <TrendBlock
          title={t('Gross volume')}
          caption={t('Gross volume over time')}
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          metric={{ name: t('Gross volume'), get: (x) => x.gross, format: fmt }}
          extra={[
            { header: t('Fees'), get: (x) => money(x.fees, cur) },
            { header: tc('count', 'Approved'), get: (x) => formatNumber(x.approved) },
            { header: tc('count', 'Rejected'), get: (x) => formatNumber(x.rejected) },
          ]}
        />
        <TrendBlock
          title={t('Approved payments')}
          caption={t('Approved payments over time')}
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          height={170}
          metric={{ name: tc('count', 'Approved'), get: (x) => x.approved, format: (n) => formatNumber(Math.round(n)), integer: true }}
        />
      </SectionCard>
      <SectionCard
        id="kpi-sales-methods"
        title={t('By payment method and card network')}
        help={t('Where the volume comes from. Shares add up to the gross volume of the period.')}
        empty={empty ? t('Nothing to split yet.') : null}
      >
        <BreakdownBlock
          title={t('Payment method')}
          caption={t('Volume by payment method')}
          first="Method"
          columns={cols}
          rows={rows(r.byMethod, methodName)}
        />
        <BreakdownBlock
          title={t('Card network')}
          caption={t('Volume by card network')}
          first="Network"
          columns={cols}
          rows={rows(r.byBrand, brandName)}
        />
      </SectionCard>
      <SectionCard
        id="kpi-sales-ticket"
        title={t('Ticket size')}
        help={t('How the approved payments spread over amount bands.')}
        empty={tot.approved === 0 ? t('No approved payments in this period.') : null}
      >
        <ChartBlock
          caption={t('Approved payments by amount band')}
          columns={[{ header: t('Amount') }, { header: t('Payments'), align: 'right' }, { header: t('Volume'), align: 'right' }]}
          rows={bands.map((b) => [
            b.to === null ? t('{from} and above', { from: edge(b.from) }) : t('{from} to {to}', { from: edge(b.from), to: edge(b.to) }),
            formatNumber(b.count),
            money(b.gross, cur),
          ])}
        >
          <BarChart
            data={bands.map((b) => ({
              label: b.to === null ? `${edge(b.from)}+` : edge(b.from),
              title:
                b.to === null ? t('{from} and above', { from: edge(b.from) }) : t('{from} to {to}', { from: edge(b.from), to: edge(b.to) }),
              value: b.count,
              extra: [[t('Volume'), money(b.gross, cur)]] as Array<[string, string]>,
            }))}
            height={190}
            valueLabel={t('Payments')}
            integer
            formatY={(v) => formatNumber(Math.round(v))}
            ariaLabel={t('Approved payments by amount band')}
          />
        </ChartBlock>
      </SectionCard>
      <SectionCard
        id="kpi-sales-when"
        title={t('Best days and hours')}
        help={t('When approved volume arrives, in your time zone.')}
        empty={tot.approved === 0 ? t('No approved payments in this period.') : null}
      >
        <ChartBlock
          title={t('By weekday')}
          caption={t('Gross volume by weekday')}
          columns={[
            { header: t('Weekday') },
            { header: t('Gross volume'), align: 'right' },
            { header: tc('count', 'Approved'), align: 'right' },
          ]}
          rows={r.weekdays.map((x) => [weekdayShort(x.weekday), money(x.gross, cur), formatNumber(x.approved)])}
        >
          <BarChart data={dayBars} height={170} valueLabel={t('Gross volume')} formatY={fmt} ariaLabel={t('Gross volume by weekday')} />
        </ChartBlock>
        <ChartBlock
          title={t('By hour of the day')}
          caption={t('Gross volume by hour')}
          columns={[
            { header: t('Hour') },
            { header: t('Gross volume'), align: 'right' },
            { header: tc('count', 'Approved'), align: 'right' },
          ]}
          rows={r.hours.map((x) => [`${String(x.hour).padStart(2, '0')}:00`, money(x.gross, cur), formatNumber(x.approved)])}
        >
          <BarChart
            data={hourBars}
            height={170}
            valueLabel={t('Gross volume')}
            formatY={fmt}
            ariaLabel={t('Gross volume by hour of the day')}
          />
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
