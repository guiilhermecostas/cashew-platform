import { kpiRatios, type KpiReport } from '@cashew/shared';
import { BarChart } from '../../../components/charts';
import { Table } from '../../../components/ui';
import { formatDateTime, formatNumber, money } from '../../../lib/format';
import { dayLong, dayShort, formatDuration, formatRate, percentDelta, pointsDelta, trimZeros } from '../format';
import { ChartBlock, SectionCard, Tile } from '../parts';
import { t, tc } from '../../../i18n';

/** Money that went back to customers: amount, count and rate, when it happens, how fast, and the biggest refunds. */
export function RefundsSection({ r }: { r: KpiReport }) {
  const cur = r.currency;
  const tot = r.totals.current;
  const p = r.totals.previous;
  const a = kpiRatios(tot);
  const b = kpiRatios(p);
  const weekly = r.granularity === 'week';

  return (
    <SectionCard
      id="kpi-refunds"
      title={t('Refunds')}
      help={t('Money returned to customers in this period, counted on the day the refund was issued.')}
      empty={tot.refundCount === 0 && p.refundCount === 0 ? t('No refunds in this period or the one before it.') : null}
    >
      <div className="kpi-tiles kpi-tiles-sm">
        <Tile
          label={t('Refunded amount')}
          value={money(tot.refundAmount, cur)}
          delta={percentDelta(tot.refundAmount, p.refundAmount, 'down')}
          caption={t('This period')}
        />
        <Tile
          label={t('Refunds')}
          value={formatNumber(tot.refundCount)}
          delta={percentDelta(tot.refundCount, p.refundCount, 'down')}
          caption={t('Count')}
        />
        <Tile
          label={t('Refund rate')}
          info={t('Refunded amount divided by gross volume of the same period.')}
          value={formatRate(a.refundRate)}
          delta={pointsDelta(a.refundRate, b.refundRate, 'down')}
          caption={t('Of gross volume')}
        />
        <Tile
          label={t('Time to refund')}
          info={t('Average time between the original payment and its refund.')}
          value={formatDuration(r.refunds.averageHoursToRefund)}
          caption={t('Average')}
        />
      </div>

      <ChartBlock
        title={weekly ? t('Refunded amount per week') : t('Refunded amount per day')}
        caption={weekly ? t('Refunds per week') : t('Refunds per day')}
        columns={[
          { header: weekly ? t('Week starting') : t('Day') },
          { header: t('Refunded amount'), align: 'right' },
          { header: t('Refunds'), align: 'right' },
        ]}
        rows={r.series.map((s) => [dayLong(s.date), money(s.refundAmount, cur), formatNumber(s.refundCount)])}
      >
        <BarChart
          height={180}
          valueLabel={tc('count', 'Refunded')}
          formatY={(v) => trimZeros(money(Math.round(v), cur, { compact: true }))}
          data={r.series.map((s) => ({
            label: dayShort(s.date),
            title: weekly ? t('Week of {date}', { date: dayLong(s.date) }) : dayLong(s.date),
            value: s.refundAmount,
            extra: [[t('Refunds'), formatNumber(s.refundCount)]],
          }))}
          ariaLabel={
            weekly
              ? t('Refunded amount per week in {cur}. Total {total} in {n} refunds.', {
                  cur,
                  total: money(tot.refundAmount, cur),
                  n: formatNumber(tot.refundCount),
                })
              : t('Refunded amount per day in {cur}. Total {total} in {n} refunds.', {
                  cur,
                  total: money(tot.refundAmount, cur),
                  n: formatNumber(tot.refundCount),
                })
          }
        />
      </ChartBlock>

      <div className="kpi-block">
        <div className="kpi-block-head">
          <h3>{t('Largest refunds')}</h3>
        </div>
        {r.refunds.largest.length === 0 ? (
          <p className="kpi-empty">{t('No refunds in this period.')}</p>
        ) : (
          <Table caption={t('Largest refunds in this period')}>
            <thead>
              <tr>
                <th scope="col">{t('Payment')}</th>
                <th scope="col" className="right">
                  {tc('count', 'Refunded')}
                </th>
                <th scope="col">{t('Date')}</th>
              </tr>
            </thead>
            <tbody>
              {r.refunds.largest.map((x, i) => (
                <tr key={`${x.id}-${i}`}>
                  <td className="mono">{x.id}</td>
                  <td className="right num">{money(x.amount, cur)}</td>
                  <td>
                    <time dateTime={x.createdAt}>{formatDateTime(x.createdAt)}</time>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </div>
    </SectionCard>
  );
}
