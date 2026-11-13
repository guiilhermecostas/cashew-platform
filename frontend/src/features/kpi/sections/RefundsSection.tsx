import { kpiRatios, type KpiReport } from '@cashew/shared';
import { BarChart } from '../../../components/charts';
import { Table } from '../../../components/ui';
import { formatDateTime, formatNumber, money } from '../../../lib/format';
import { dayLong, dayShort, formatDuration, formatRate, percentDelta, pointsDelta, trimZeros } from '../format';
import { ChartBlock, SectionCard, Tile } from '../parts';

/** Money that went back to customers: amount, count and rate, when it happens, how fast, and the biggest refunds. */
export function RefundsSection({ r }: { r: KpiReport }) {
  const cur = r.currency;
  const t = r.totals.current;
  const p = r.totals.previous;
  const a = kpiRatios(t);
  const b = kpiRatios(p);
  const unit = r.granularity === 'week' ? 'week' : 'day';
  const weekly = r.granularity === 'week';

  return (
    <SectionCard
      id="kpi-refunds"
      title="Refunds"
      help="Money returned to customers in this period, counted on the day the refund was issued."
      empty={t.refundCount === 0 && p.refundCount === 0 ? 'No refunds in this period or the one before it.' : null}
    >
      <div className="kpi-tiles kpi-tiles-sm">
        <Tile
          label="Refunded amount"
          value={money(t.refundAmount, cur)}
          delta={percentDelta(t.refundAmount, p.refundAmount, 'down')}
          caption="This period"
        />
        <Tile
          label="Refunds"
          value={formatNumber(t.refundCount)}
          delta={percentDelta(t.refundCount, p.refundCount, 'down')}
          caption="Count"
        />
        <Tile
          label="Refund rate"
          info="Refunded amount divided by gross volume of the same period."
          value={formatRate(a.refundRate)}
          delta={pointsDelta(a.refundRate, b.refundRate, 'down')}
          caption="Of gross volume"
        />
        <Tile
          label="Time to refund"
          info="Average time between the original payment and its refund."
          value={formatDuration(r.refunds.averageHoursToRefund)}
          caption="Average"
        />
      </div>

      <ChartBlock
        title={`Refunded amount per ${unit}`}
        caption={`Refunds per ${unit}`}
        columns={[
          { header: weekly ? 'Week starting' : 'Day' },
          { header: 'Refunded amount', align: 'right' },
          { header: 'Refunds', align: 'right' },
        ]}
        rows={r.series.map((s) => [dayLong(s.date), money(s.refundAmount, cur), formatNumber(s.refundCount)])}
      >
        <BarChart
          height={180}
          valueLabel="Refunded"
          formatY={(v) => trimZeros(money(Math.round(v), cur, { compact: true }))}
          data={r.series.map((s) => ({
            label: dayShort(s.date),
            title: weekly ? `Week of ${dayLong(s.date)}` : dayLong(s.date),
            value: s.refundAmount,
            extra: [['Refunds', formatNumber(s.refundCount)]],
          }))}
          ariaLabel={`Refunded amount per ${unit} in ${cur}. Total ${money(t.refundAmount, cur)} in ${formatNumber(t.refundCount)} refunds.`}
        />
      </ChartBlock>

      <div className="kpi-block">
        <div className="kpi-block-head">
          <h3>Largest refunds</h3>
        </div>
        {r.refunds.largest.length === 0 ? (
          <p className="kpi-empty">No refunds in this period.</p>
        ) : (
          <Table caption="Largest refunds in this period">
            <thead>
              <tr>
                <th scope="col">Payment</th>
                <th scope="col" className="right">
                  Refunded
                </th>
                <th scope="col">Date</th>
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
