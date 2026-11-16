import type { KpiReport } from '@cashew/shared';
import { BarChart } from '../../../components/charts';
import { formatNumber, money } from '../../../lib/format';
import { PayoutStatusBadge } from '../../balances/PayoutStatus';
import { dayLong, dayShort, formatDays, formatDuration, percentDelta, trimZeros } from '../format';
import { ChartBlock, SectionCard, Tile } from '../parts';
import { t, tc } from '../../../i18n';

/** Payouts ("saques"): what was paid to your wallet, by status, over time, how long it takes, and what is still on its way to your balance. */
export function PayoutsSection({ r }: { r: KpiReport }) {
  const cur = r.currency;
  const tot = r.totals.current;
  const p = r.totals.previous;
  const py = r.payouts;
  const weekly = r.granularity === 'week';
  const requested = py.byStatus.reduce((n, s) => n + s.count, 0);
  const average = tot.payoutCount > 0 ? Math.round(tot.payoutAmount / tot.payoutCount) : null;
  const nothing = requested === 0 && p.payoutCount === 0 && py.available === 0 && py.notSettled === 0;

  return (
    <SectionCard
      id="kpi-payouts"
      title={t('Payouts')}
      help={t('Money withdrawn from your balance in USDT, and what is still waiting to settle.')}
      empty={nothing ? t('No payouts in this period and no balance yet.') : null}
    >
      <div className="kpi-tiles kpi-tiles-sm">
        <Tile
          label={t('Paid out')}
          info={t('Withdrawals paid to your wallet, counted by the day you requested them.')}
          value={money(tot.payoutAmount, cur)}
          delta={percentDelta(tot.payoutAmount, p.payoutAmount, 'none')}
          caption={`${formatNumber(tot.payoutCount)} ${tot.payoutCount === 1 ? 'payout' : 'payouts'}`}
        />
        <Tile label={t('Average payout')} value={average === null ? '—' : money(average, cur)} caption={t('Per paid payout')} />
        <Tile
          label={t('Time to arrive')}
          info={t('Average time from the request to the USDT being sent to your wallet.')}
          value={formatDuration(py.averageHoursToPaid)}
          caption={t('Request to paid')}
        />
        <Tile
          label={t('Between payouts')}
          info={t('Average gap between your payout requests in this period.')}
          value={formatDays(py.averageDaysBetween)}
          caption={t('Average')}
        />
        <Tile
          label={t('Available now')}
          info={t('Settled funds you can pay out today. Same number as on the Balances page.')}
          value={money(py.available, cur)}
          caption={t('Ready to pay out')}
        />
        <Tile
          label={t('Not yet settled')}
          info={t('Funds from recent payments that become available after the settlement delay.')}
          value={money(py.notSettled, cur)}
          caption={t('On the way')}
        />
      </div>

      <div className="kpi-cols">
        <ChartBlock
          title={t('By status')}
          caption={t('Payouts by status')}
          columns={[{ header: t('Status') }, { header: t('Payouts'), align: 'right' }, { header: t('Amount'), align: 'right' }]}
          rows={py.byStatus.map((s) => [
            <PayoutStatusBadge key={s.status} status={s.status} />,
            formatNumber(s.count),
            money(s.amount, cur),
          ])}
        >
          <ul className="kpi-statuses" aria-label={t('Payouts by status')}>
            {py.byStatus.map((s) => (
              <li key={s.status}>
                <PayoutStatusBadge status={s.status} />
                <span className="num">{formatNumber(s.count)}</span>
                <b className="num">{money(s.amount, cur)}</b>
              </li>
            ))}
          </ul>
        </ChartBlock>

        <ChartBlock
          title={t('Upcoming settlement')}
          caption={t('Funds becoming available in the next 7 days')}
          columns={[{ header: t('Day') }, { header: t('Becomes available'), align: 'right' }]}
          rows={py.upcoming.map((u) => [dayLong(u.date), money(u.amount, cur)])}
        >
          {py.upcoming.length === 0 ? (
            <p className="kpi-empty">{t('Nothing is waiting to settle in the next 7 days.')}</p>
          ) : (
            <ul className="kpi-statuses" aria-label={t('Funds becoming available in the next 7 days')}>
              {py.upcoming.map((u) => (
                <li key={u.date}>
                  <span>{dayLong(u.date)}</span>
                  <span />
                  <b className="num">{money(u.amount, cur)}</b>
                </li>
              ))}
            </ul>
          )}
        </ChartBlock>
      </div>

      <ChartBlock
        title={weekly ? t('Payouts per week') : t('Payouts per day')}
        caption={weekly ? t('Payouts requested per week') : t('Payouts requested per day')}
        columns={[
          { header: weekly ? t('Week starting') : t('Day') },
          { header: tc('count', 'Requested'), align: 'right' },
          { header: t('Payouts'), align: 'right' },
        ]}
        rows={r.series.map((s) => [dayLong(s.date), money(s.payoutAmount, cur), formatNumber(s.payoutCount)])}
      >
        <BarChart
          height={170}
          valueLabel={tc('count', 'Requested')}
          formatY={(v) => trimZeros(money(Math.round(v), cur, { compact: true }))}
          data={r.series.map((s) => ({
            label: dayShort(s.date),
            title: weekly ? t('Week of {date}', { date: dayLong(s.date) }) : dayLong(s.date),
            value: s.payoutAmount,
            extra: [[t('Payouts'), formatNumber(s.payoutCount)]],
          }))}
          ariaLabel={
            weekly
              ? t('Payouts requested per week in {cur}. {n} payouts in this period.', { cur, n: formatNumber(requested) })
              : t('Payouts requested per day in {cur}. {n} payouts in this period.', { cur, n: formatNumber(requested) })
          }
        />
      </ChartBlock>
    </SectionCard>
  );
}
