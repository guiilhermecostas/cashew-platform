import { useMemo, useState } from 'react';
import { argMax, formatHour, hourWindow, type KpiReport } from '@cashew/shared';
import { BarChart, HeatLegend, Heatmap } from '../../../components/charts';
import { Segmented } from '../../../components/ui';
import { formatNumber, money } from '../../../lib/format';
import { trimZeros } from '../format';
import { ChartBlock, SectionCard, share } from '../parts';
import { rich, t } from '../../../i18n';
import { weekdayName, weekdayShort } from '../sharedTexts';

type Metric = 'volume' | 'count';
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const bold = (c: string) => <b>{c}</b>;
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
  const label = metric === 'count' ? t('Approved payments') : t('Gross volume');

  return (
    <SectionCard
      id="kpi-hours"
      title={t('Best hours')}
      help={t('When your customers pay, in your time zone ({zone}). Hours follow your local clock, including daylight saving.', {
        zone: r.timeZone,
      })}
      empty={total.approved === 0 ? t('No approved payments in this period, so there is no busiest hour yet.') : null}
    >
      <ChartBlock
        title={t('By hour of the day')}
        caption={t('Approved payments by hour of the day')}
        note={
          peak >= 0 ? (
            <>
              {rich('Peak hour: <b>{hours}</b>', { b: bold }, { hours: hourRange(peak) })}
              {busiest && (
                <>
                  {' '}
                  {rich(
                    '· Busiest 3 hours: <b>{hours}</b> ({share} of payments)',
                    { b: bold },
                    { hours: `${formatHour(busiest.start)}–${formatHour(busiest.end)}`, share: share(busiest.total, total.approved) },
                  )}
                </>
              )}
              {quiet && (
                <>
                  {' '}
                  {rich(
                    '· Quiet hours: <b>{hours}</b>, a good window for maintenance or promotions',
                    { b: bold },
                    { hours: `${formatHour(quiet.start)}–${formatHour(quiet.end)}` },
                  )}
                </>
              )}
            </>
          ) : undefined
        }
        columns={[{ header: t('Hour') }, { header: t('Approved payments'), align: 'right' }, { header: t('Gross volume'), align: 'right' }]}
        rows={r.hours.map((h) => [hourRange(h.hour), formatNumber(h.approved), money(h.gross, cur)])}
        controls={
          <Segmented
            label={t('Measure')}
            value={metric}
            onChange={setMetric}
            options={[
              { value: 'count', label: t('Payments') },
              { value: 'volume', label: t('Volume') },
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
              [t('Payments'), formatNumber(h.approved)],
              [t('Volume'), money(h.gross, cur)],
            ],
          }))}
          ariaLabel={
            peak >= 0
              ? t('{label} by hour of the day. Peak hour {hours}.', { label, hours: hourRange(peak) })
              : t('{label} by hour of the day.', { label })
          }
        />
      </ChartBlock>

      <ChartBlock
        title={t('Weekday and hour')}
        caption={t('Approved payments by weekday and hour of the day')}
        columns={[{ header: t('Day') }, ...HOURS.map((h) => ({ header: String(h).padStart(2, '0'), align: 'right' as const }))]}
        rows={r.heatmap.map((row, d) => [weekdayName(d), ...row.map((n) => formatNumber(n))])}
      >
        <Heatmap
          values={r.heatmap}
          rowLabels={Array.from({ length: 7 }, (_, d) => weekdayShort(d))}
          colLabels={HOURS.map((h) => String(h).padStart(2, '0'))}
          valueLabel={t('Approved payments')}
          describe={(row, col, v) => [`${weekdayName(row)}, ${hourRange(col)}`, formatNumber(v)]}
          ariaLabel={t('Heatmap of approved payments by weekday and hour of the day. Use the table view for exact numbers.')}
        />
        <HeatLegend />
      </ChartBlock>
    </SectionCard>
  );
}
