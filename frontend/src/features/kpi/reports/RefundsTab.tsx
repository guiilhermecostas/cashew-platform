import { KPI_REFUND_BAND_HOURS, safeRatio, type KpiRefundsReport } from '@cashew/shared';
import { BarChart } from '../../../components/charts';
import { formatNumber, money } from '../../../lib/format';
import { formatDuration, formatRate, percentDelta, pointsDelta } from '../format';
import { ChartBlock, SectionCard, Tile, share } from '../parts';
import { BreakdownBlock, TrendBlock, againstText, axisMoney, brandName, methodName, type BreakdownRow } from '../reportParts';
import { ReportFrame } from '../ReportFrame';
import { useKpiReport } from '../reportApi';
import { useKpiFilters } from '../useKpiFilters';
import { t, tn, tc } from '../../../i18n';

const bandName = (x: number): string => (x < 24 ? tn(x, '{n} hour', '{n} hours') : tn(x / 24, '{n} day', '{n} days'));
const bandLabel = (i: number): string => {
  const h = KPI_REFUND_BAND_HOURS;
  return i < h.length ? t('Under {time}', { time: bandName(h[i]!) }) : t('{time} or more', { time: bandName(h.at(-1)!) });
};
/** The short form on the chart's axis: "<24 hours", "7 days+". */
const bandShort = (i: number): string => {
  const h = KPI_REFUND_BAND_HOURS;
  return i < h.length ? t('<{time}', { time: bandName(h[i]!) }) : t('{time}+', { time: bandName(h.at(-1)!) });
};

function RefundsView({ r }: { r: KpiRefundsReport }) {
  const cur = r.meta.currency;
  const tot = r.totals.current;
  const p = r.totals.previous;
  const against = againstText(r.meta);
  const rateOf = (x: typeof tot) => safeRatio(x.amount, x.gross);
  const rows = (list: KpiRefundsReport['byMethod'], name: (k: string) => string): BreakdownRow[] =>
    list.map((m) => ({
      key: m.key,
      label: name(m.key),
      value: m.amount,
      display: `${money(m.amount, cur)} · ${share(m.amount, tot.amount)}`,
      cells: [formatNumber(m.count), money(m.amount, cur), share(m.amount, tot.amount)],
    }));
  const cols = [
    { header: t('Refunds'), align: 'right' as const },
    { header: t('Amount'), align: 'right' as const },
    { header: t('Share'), align: 'right' as const },
  ];
  return (
    <>
      <div className="kpi-tiles">
        <Tile
          label={t('Refunded amount')}
          value={money(tot.amount, cur)}
          delta={p ? percentDelta(tot.amount, p.amount, 'down', against) : undefined}
          caption={t('Returned to customers')}
        />
        <Tile
          label={t('Refunds')}
          value={formatNumber(tot.count)}
          delta={p ? percentDelta(tot.count, p.count, 'down', against) : undefined}
          caption={t('Count')}
        />
        <Tile
          label={t('Refund rate')}
          value={formatRate(rateOf(tot))}
          delta={p ? pointsDelta(rateOf(tot), rateOf(p), 'down', against) : undefined}
          caption={t('Of gross volume')}
        />
        <Tile
          label={t('Full / partial')}
          value={`${formatNumber(tot.full)} / ${formatNumber(tot.partial)}`}
          caption={t('Refunds of payments now fully refunded / the rest')}
        />
        <Tile label={t('Time to refund')} value={formatDuration(tot.averageHoursToRefund)} caption={t('Average, after the payment')} />
      </div>
      <SectionCard
        id="kpi-ref-trend"
        title={t('Refunds over time')}
        help={t('Counted on the day the refund was issued.')}
        empty={tot.count === 0 && (p?.count ?? 0) === 0 ? t('No refunds in this period.') : null}
      >
        <TrendBlock
          title={t('Refunded amount')}
          caption={t('Refunded amount over time')}
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          metric={{ name: tc('count', 'Refunded'), get: (x) => x.amount, format: axisMoney(cur) }}
          extra={[{ header: t('Refunds'), get: (x) => formatNumber(x.count) }]}
          height={190}
        />
      </SectionCard>
      <SectionCard
        id="kpi-ref-time"
        title={t('How fast refunds happen')}
        help={t('Time between the payment and its refund.')}
        empty={tot.count === 0 ? t('No refunds in this period.') : null}
      >
        <ChartBlock
          caption={t('Refunds by time since the payment')}
          columns={[{ header: t('Time since payment') }, { header: t('Refunds'), align: 'right' }]}
          rows={r.timeToRefund.map((b, i) => [bandLabel(i), formatNumber(b.count)])}
        >
          <BarChart
            data={r.timeToRefund.map((b, i) => ({
              label: bandShort(i),
              title: bandLabel(i),
              value: b.count,
            }))}
            height={180}
            valueLabel={t('Refunds')}
            integer
            formatY={(v) => formatNumber(Math.round(v))}
            ariaLabel={t('Refunds by time since the payment')}
          />
        </ChartBlock>
      </SectionCard>
      <SectionCard
        id="kpi-ref-split"
        title={t('By method and card network')}
        help={t('Method and network of the payment that was refunded.')}
        empty={tot.count === 0 ? t('No refunds in this period.') : null}
      >
        <BreakdownBlock
          title={t('Payment method')}
          caption={t('Refunds by payment method')}
          first="Method"
          columns={cols}
          rows={rows(r.byMethod, methodName)}
        />
        <BreakdownBlock
          title={t('Card network')}
          caption={t('Refunds by card network')}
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
