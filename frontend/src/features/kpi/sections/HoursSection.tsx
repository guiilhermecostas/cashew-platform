import { useMemo, useState } from 'react';
import { KPI_WEEKDAYS, KPI_WEEKDAYS_SHORT, argMax, formatHour, hourWindow, type KpiReport } from '@cashew/shared';
import { BarChart, HeatLegend, Heatmap } from '../../../components/charts';
import { Segmented } from '../../../components/ui';
import { formatNumber, money } from '../../../lib/format';
import { trimZeros } from '../format';
import { ChartBlock, SectionCard, share } from '../parts';

type Metric = 'volume' | 'count';
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourRange = (h: number) => `${formatHour(h)}–${formatHour(h + 1)}`;

/** When customers pay: volume or count per hour of the viewer's day, and a weekday x hour heatmap of approved payments. */
export function HoursSection({ r }: { r: KpiReport }) {
  const [metric, setMetric] = useState<Metric>('count');
  const cur = r.currency;
  const total = r.totals.current;
  const values = useMemo(() => r.hours.map((h) => (metric === 'volume' ? h.gross : h.approved)), [r.hours, metric]);
  const peak = argMax(values);
  const counts = useMemo(() => r.hours.map((h) => h.approved), [r.hours]);
  const busiest = useMemo(() => hourWindow(counts, 3, 'max'), [counts]);
  // Quiet hours: the calmest 3 hours (only when there is enough data to call anything quiet).
  const quiet = useMemo(() => (total.approved >= 10 ? hourWindow(counts, 3, 'min') : null), [counts, total.approved]);
  const fmt = (v: number) => (metric === 'count' ? formatNumber(Math.round(v)) : trimZeros(money(Math.round(v), cur, { compact: true })));
  const label = metric === 'count' ? 'Approved payments' : 'Gross volume';

  return (
    <SectionCard
      id="kpi-hours"
      title="Best hours"
      help={`When your customers pay, in your time zone (${r.timeZone}). Hours follow your local clock, including daylight saving.`}
      empty={total.approved === 0 ? 'No approved payments in this period, so there is no busiest hour yet.' : null}
    >
      <ChartBlock
        title="By hour of the day"
        caption="Approved payments by hour of the day"
        note={
          peak >= 0 ? (
            <>
              Peak hour: <b>{hourRange(peak)}</b>
              {busiest && (
                <>
                  {' '}
                  · Busiest 3 hours:{' '}
                  <b>
                    {formatHour(busiest.start)}–{formatHour(busiest.end)}
                  </b>{' '}
                  ({share(busiest.total, total.approved)} of payments)
                </>
              )}
              {quiet && (
                <>
                  {' '}
                  · Quiet hours:{' '}
                  <b>
                    {formatHour(quiet.start)}–{formatHour(quiet.end)}
                  </b>
                  , a good window for maintenance or promotions
                </>
              )}
            </>
          ) : undefined
        }
        columns={[{ header: 'Hour' }, { header: 'Approved payments', align: 'right' }, { header: 'Gross volume', align: 'right' }]}
        rows={r.hours.map((h) => [hourRange(h.hour), formatNumber(h.approved), money(h.gross, cur)])}
        controls={
          <Segmented
            label="Measure"
            value={metric}
            onChange={setMetric}
            options={[
              { value: 'count', label: 'Payments' },
              { value: 'volume', label: 'Volume' },
            ]}
          />
        }
      >
        <BarChart
          height={200}
          integer={metric === 'count'}
          valueLabel={label}
          formatY={fmt}
          data={r.hours.map((h, i) => ({
            label: String(h.hour).padStart(2, '0'),
            title: hourRange(h.hour),
            value: values[i]!,
            highlight: i === peak,
            extra: [
              ['Payments', formatNumber(h.approved)],
              ['Volume', money(h.gross, cur)],
            ],
          }))}
          ariaLabel={`${label} by hour of the day.${peak >= 0 ? ` Peak hour ${hourRange(peak)}.` : ''}`}
        />
      </ChartBlock>

      <ChartBlock
        title="Weekday and hour"
        caption="Approved payments by weekday and hour of the day"
        columns={[{ header: 'Day' }, ...HOURS.map((h) => ({ header: String(h).padStart(2, '0'), align: 'right' as const }))]}
        rows={r.heatmap.map((row, d) => [KPI_WEEKDAYS[d], ...row.map((n) => formatNumber(n))])}
      >
        <Heatmap
          values={r.heatmap}
          rowLabels={[...KPI_WEEKDAYS_SHORT]}
          colLabels={HOURS.map((h) => String(h).padStart(2, '0'))}
          valueLabel="Approved payments"
          describe={(row, col, v) => [`${KPI_WEEKDAYS[row]}, ${hourRange(col)}`, formatNumber(v)]}
          ariaLabel="Heatmap of approved payments by weekday and hour of the day. Use the table view for exact numbers."
        />
        <HeatLegend />
      </ChartBlock>
    </SectionCard>
  );
}
