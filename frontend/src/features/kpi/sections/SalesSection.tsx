import { useMemo, useState } from 'react';
import { kpiRatios, type KpiReport } from '@cashew/shared';
import { BarChart, ChartLegend, LineChart } from '../../../components/charts';
import { Segmented } from '../../../components/ui';
import { formatNumber, money } from '../../../lib/format';
import { dayLong, dayMs, dayShort, formatRate, trimZeros } from '../format';
import { ChartBlock, SectionCard } from '../parts';

type View = 'bars' | 'cumulative';
const titleOf = (weekly: boolean, date: string) => (weekly ? `Week of ${dayLong(date)}` : dayLong(date));

/** Sales over time: volume per day (or week), a cumulative view, and approved vs rejected counts. */
export function SalesSection({ r }: { r: KpiReport }) {
  const [view, setView] = useState<View>('bars');
  const cur = r.currency;
  const weekly = r.granularity === 'week';
  const unit = weekly ? 'week' : 'day';
  const x = useMemo(() => r.series.map((s) => dayMs(s.date)), [r.series]);
  const cumulative = useMemo(() => {
    let sum = 0;
    return r.series.map((s) => (sum += s.gross));
  }, [r.series]);
  const bars = useMemo(
    () =>
      r.series.map((s) => ({
        label: dayShort(s.date),
        title: titleOf(weekly, s.date),
        value: s.gross,
        extra: [
          ['Approved', formatNumber(s.approved)],
          ['Rejected', formatNumber(s.rejected)],
        ] as Array<[string, string]>,
      })),
    [r.series, weekly],
  );
  const counts = [
    { name: 'Approved', values: r.series.map((s) => s.approved), color: 'var(--s1)' },
    { name: 'Rejected', values: r.series.map((s) => s.rejected), color: 'var(--s2)' },
  ];
  const empty = r.totals.current.approved + r.totals.current.rejected === 0;
  const axis = (v: number) => trimZeros(money(Math.round(v), cur, { compact: true }));
  const total = money(r.totals.current.gross, cur);

  return (
    <SectionCard
      id="kpi-sales"
      title="Sales over time"
      help={`Approved volume per ${unit}, and how many payments were approved or rejected. Newest ${unit} on the right.`}
      empty={empty ? 'No payments in this period yet. Approved and rejected payments will show up here as they happen.' : null}
    >
      <ChartBlock
        title={`Volume per ${unit}`}
        caption={`Sales per ${unit}`}
        columns={[
          { header: weekly ? 'Week starting' : 'Day' },
          { header: 'Gross volume', align: 'right' },
          { header: 'Fees', align: 'right' },
          { header: 'Net volume', align: 'right' },
          { header: 'Approved', align: 'right' },
          { header: 'Rejected', align: 'right' },
          { header: 'Approval rate', align: 'right' },
        ]}
        rows={r.series.map((s) => [
          dayLong(s.date),
          money(s.gross, cur),
          money(s.fees, cur),
          money(s.gross - s.fees, cur),
          formatNumber(s.approved),
          formatNumber(s.rejected),
          formatRate(kpiRatios({ ...s, payoutCount: 0, payoutAmount: 0 }).approvalRate),
        ])}
        controls={
          <Segmented
            label="Volume view"
            value={view}
            onChange={setView}
            options={[
              { value: 'bars', label: `Per ${unit}` },
              { value: 'cumulative', label: 'Cumulative' },
            ]}
          />
        }
      >
        {view === 'bars' ? (
          <BarChart
            data={bars}
            height={230}
            valueLabel="Gross volume"
            formatY={axis}
            ariaLabel={`Gross volume per ${unit} in ${cur}, ${dayLong(r.period.from)} to ${dayLong(r.period.to)}. Total ${total}.`}
          />
        ) : (
          <LineChart
            x={x}
            height={230}
            series={[{ name: 'Cumulative gross volume', values: cumulative, area: true }]}
            formatY={axis}
            formatX={(t) => dayShort(new Date(t).toISOString().slice(0, 10))}
            formatTitle={(t) => dayLong(new Date(t).toISOString().slice(0, 10))}
            ariaLabel={`Cumulative gross volume in ${cur}, reaching ${total}.`}
          />
        )}
      </ChartBlock>

      <ChartBlock
        title={`Approved and rejected payments per ${unit}`}
        caption={`Payment counts per ${unit}`}
        columns={[
          { header: weekly ? 'Week starting' : 'Day' },
          { header: 'Approved', align: 'right' },
          { header: 'Rejected', align: 'right' },
        ]}
        rows={r.series.map((s) => [dayLong(s.date), formatNumber(s.approved), formatNumber(s.rejected)])}
      >
        <LineChart
          x={x}
          height={170}
          series={counts}
          integer
          formatY={(v) => formatNumber(Math.round(v))}
          formatX={(t) => dayShort(new Date(t).toISOString().slice(0, 10))}
          formatTitle={(t) => dayLong(new Date(t).toISOString().slice(0, 10))}
          ariaLabel={`Approved and rejected payments per ${unit}. ${formatNumber(r.totals.current.approved)} approved, ${formatNumber(r.totals.current.rejected)} rejected.`}
        />
        <ChartLegend series={counts} />
      </ChartBlock>
    </SectionCard>
  );
}
