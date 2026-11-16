import { useMemo, useState } from 'react';
import { argMax, type KpiReport } from '@cashew/shared';
import { BarChart, HBars } from '../../../components/charts';
import { Segmented } from '../../../components/ui';
import { formatNumber, money } from '../../../lib/format';
import { dayLong, trimZeros } from '../format';
import { ChartBlock, SectionCard, share } from '../parts';
import { rich, t } from '../../../i18n';
import { weekdayName, weekdayShort } from '../sharedTexts';

type Metric = 'volume' | 'count' | 'average';
const avg = (d: KpiReport['weekdays'][number]) => (d.days > 0 ? Math.round(d.gross / d.days) : 0);

/** Which weekdays earn the most: totals, counts and the average per such day; plus the five best individual days. */
export function DaysSection({ r }: { r: KpiReport }) {
  const [metric, setMetric] = useState<Metric>('volume');
  const cur = r.currency;
  const total = r.totals.current;
  const values = useMemo(
    () => r.weekdays.map((d) => (metric === 'volume' ? d.gross : metric === 'count' ? d.approved : avg(d))),
    [r.weekdays, metric],
  );
  const best = argMax(values);
  const fmt = (v: number) => (metric === 'count' ? formatNumber(Math.round(v)) : trimZeros(money(Math.round(v), cur, { compact: true })));
  const label = metric === 'volume' ? t('Gross volume') : metric === 'count' ? t('Approved payments') : t('Average volume per day');
  const bestName = best >= 0 ? weekdayName(best) : null;

  return (
    <SectionCard
      id="kpi-days"
      title={t('Best days')}
      help={t('Which days of the week bring in the most money. The strongest day is highlighted.')}
      empty={total.approved === 0 ? t('No approved payments in this period, so there is no best day yet.') : null}
    >
      <div className="kpi-cols">
        <ChartBlock
          title={t('By day of the week')}
          caption={t('Approved payments by day of the week')}
          note={
            bestName
              ? rich(
                  'Best day: <b>{day}</b> ({volume} of volume, {payments} of payments).',
                  { b: (c) => <b>{c}</b> },
                  {
                    day: bestName,
                    volume: share(r.weekdays[best]!.gross, total.gross),
                    payments: share(r.weekdays[best]!.approved, total.approved),
                  },
                )
              : undefined
          }
          columns={[
            { header: t('Day') },
            { header: t('Gross volume'), align: 'right' },
            { header: t('Share of volume'), align: 'right' },
            { header: t('Approved payments'), align: 'right' },
            { header: t('Average volume per day'), align: 'right' },
          ]}
          rows={r.weekdays.map((d) => [
            weekdayName(d.weekday),
            money(d.gross, cur),
            share(d.gross, total.gross),
            formatNumber(d.approved),
            money(avg(d), cur),
          ])}
          controls={
            <Segmented
              label={t('Measure')}
              value={metric}
              onChange={setMetric}
              options={[
                { value: 'volume', label: t('Volume') },
                { value: 'count', label: t('Payments') },
                { value: 'average', label: t('Avg per day') },
              ]}
            />
          }
        >
          <BarChart
            height={210}
            integer={metric === 'count'}
            maxBarWidth={36}
            valueLabel={label}
            formatY={fmt}
            data={r.weekdays.map((d, i) => ({
              label: weekdayShort(d.weekday),
              title: weekdayName(d.weekday),
              value: values[i]!,
              highlight: i === best,
              extra: [
                [t('Payments'), formatNumber(d.approved)],
                [t('Average per day'), money(avg(d), cur)],
              ],
            }))}
            ariaLabel={
              bestName
                ? t('{label} by day of the week. Best day: {day}.', { label, day: bestName })
                : t('{label} by day of the week.', { label })
            }
          />
        </ChartBlock>

        <ChartBlock
          title={t('Top 5 days')}
          caption={t('Five best individual days')}
          columns={[
            { header: t('Day') },
            { header: t('Gross volume'), align: 'right' },
            { header: t('Approved payments'), align: 'right' },
          ]}
          rows={r.topDays.map((d) => [dayLong(d.date), money(d.gross, cur), formatNumber(d.approved)])}
        >
          <HBars
            ariaLabel={t('Five best individual days by volume')}
            max={r.topDays[0]?.gross}
            rows={r.topDays.map((d) => ({
              label: dayLong(d.date),
              value: d.gross,
              display: (
                <>
                  {money(d.gross, cur)} <span className="muted small">· {formatNumber(d.approved)}</span>
                </>
              ),
            }))}
          />
        </ChartBlock>
      </div>
    </SectionCard>
  );
}
