import type { KpiReport } from '@cashew/shared';
import { BarChart } from '../../../components/charts';
import { formatNumber, money } from '../../../lib/format';
import { PayoutStatusBadge } from '../../balances/PayoutStatus';
import { dayLong, dayShort, formatDays, formatDuration, percentDelta, trimZeros } from '../format';
import { ChartBlock, SectionCard, Tile } from '../parts';

/** Payouts ("saques"): what was paid to your wallet, by status, over time, how long it takes, and what is still on its way to your balance. */
export function PayoutsSection({ r }: { r: KpiReport }) {
  const cur = r.currency;
  const t = r.totals.current;
  const p = r.totals.previous;
  const py = r.payouts;
  const unit = r.granularity === 'week' ? 'week' : 'day';
  const weekly = r.granularity === 'week';
  const requested = py.byStatus.reduce((n, s) => n + s.count, 0);
  const average = t.payoutCount > 0 ? Math.round(t.payoutAmount / t.payoutCount) : null;
  const nothing = requested === 0 && p.payoutCount === 0 && py.available === 0 && py.notSettled === 0;

  return (
    <SectionCard
      id="kpi-payouts"
      title="Payouts"
      help="Money withdrawn from your balance in USDT, and what is still waiting to settle."
      empty={nothing ? 'No payouts in this period and no balance yet.' : null}
    >
      <div className="kpi-tiles kpi-tiles-sm">
        <Tile
          label="Paid out"
          info="Withdrawals paid to your wallet, counted by the day you requested them."
          value={money(t.payoutAmount, cur)}
          delta={percentDelta(t.payoutAmount, p.payoutAmount, 'none')}
          caption={`${formatNumber(t.payoutCount)} ${t.payoutCount === 1 ? 'payout' : 'payouts'}`}
        />
        <Tile label="Average payout" value={average === null ? '—' : money(average, cur)} caption="Per paid payout" />
        <Tile
          label="Time to arrive"
          info="Average time from the request to the USDT being sent to your wallet."
          value={formatDuration(py.averageHoursToPaid)}
          caption="Request to paid"
        />
        <Tile
          label="Between payouts"
          info="Average gap between your payout requests in this period."
          value={formatDays(py.averageDaysBetween)}
          caption="Average"
        />
        <Tile
          label="Available now"
          info="Settled funds you can pay out today. Same number as on the Balances page."
          value={money(py.available, cur)}
          caption="Ready to pay out"
        />
        <Tile
          label="Not yet settled"
          info="Funds from recent payments that become available after the settlement delay."
          value={money(py.notSettled, cur)}
          caption="On the way"
        />
      </div>

      <div className="kpi-cols">
        <ChartBlock
          title="By status"
          caption="Payouts by status"
          columns={[{ header: 'Status' }, { header: 'Payouts', align: 'right' }, { header: 'Amount', align: 'right' }]}
          rows={py.byStatus.map((s) => [
            <PayoutStatusBadge key={s.status} status={s.status} />,
            formatNumber(s.count),
            money(s.amount, cur),
          ])}
        >
          <ul className="kpi-statuses" aria-label="Payouts by status">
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
          title="Upcoming settlement"
          caption="Funds becoming available in the next 7 days"
          columns={[{ header: 'Day' }, { header: 'Becomes available', align: 'right' }]}
          rows={py.upcoming.map((u) => [dayLong(u.date), money(u.amount, cur)])}
        >
          {py.upcoming.length === 0 ? (
            <p className="kpi-empty">Nothing is waiting to settle in the next 7 days.</p>
          ) : (
            <ul className="kpi-statuses" aria-label="Funds becoming available in the next 7 days">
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
        title={`Payouts per ${unit}`}
        caption={`Payouts requested per ${unit}`}
        columns={[
          { header: weekly ? 'Week starting' : 'Day' },
          { header: 'Requested', align: 'right' },
          { header: 'Payouts', align: 'right' },
        ]}
        rows={r.series.map((s) => [dayLong(s.date), money(s.payoutAmount, cur), formatNumber(s.payoutCount)])}
      >
        <BarChart
          height={170}
          valueLabel="Requested"
          formatY={(v) => trimZeros(money(Math.round(v), cur, { compact: true }))}
          data={r.series.map((s) => ({
            label: dayShort(s.date),
            title: weekly ? `Week of ${dayLong(s.date)}` : dayLong(s.date),
            value: s.payoutAmount,
            extra: [['Payouts', formatNumber(s.payoutCount)]],
          }))}
          ariaLabel={`Payouts requested per ${unit} in ${cur}. ${formatNumber(requested)} payouts in this period.`}
        />
      </ChartBlock>
    </SectionCard>
  );
}
