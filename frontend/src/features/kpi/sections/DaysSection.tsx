import { useMemo, useState } from 'react';
import { KPI_WEEKDAYS, KPI_WEEKDAYS_SHORT, argMax, type KpiReport } from '@cashew/shared';
import { BarChart, HBars } from '../../../components/charts';
import { Segmented } from '../../../components/ui';
import { formatNumber, money } from '../../../lib/format';
import { dayLong, trimZeros } from '../format';
import { ChartBlock, SectionCard, share } from '../parts';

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
  const label = metric === 'volume' ? 'Gross volume' : metric === 'count' ? 'Approved payments' : 'Average volume per day';
  const bestName = best >= 0 ? KPI_WEEKDAYS[best] : null;

  return (
    <SectionCard
      id="kpi-days"
      title="Best days"
      help="Which days of the week bring in the most money. The strongest day is highlighted."
      empty={total.approved === 0 ? 'No approved payments in this period, so there is no best day yet.' : null}
    >
      <div className="kpi-cols">
        <ChartBlock
          title="By day of the week"
          caption="Approved payments by day of the week"
          note={
            bestName ? (
              <>
                Best day: <b>{bestName}</b> ({share(r.weekdays[best]!.gross, total.gross)} of volume,{' '}
                {share(r.weekdays[best]!.approved, total.approved)} of payments).
              </>
            ) : undefined
          }
          columns={[
            { header: 'Day' },
            { header: 'Gross volume', align: 'right' },
            { header: 'Share of volume', align: 'right' },
            { header: 'Approved payments', align: 'right' },
            { header: 'Average volume per day', align: 'right' },
          ]}
          rows={r.weekdays.map((d) => [
            KPI_WEEKDAYS[d.weekday],
            money(d.gross, cur),
            share(d.gross, total.gross),
            formatNumber(d.approved),
            money(avg(d), cur),
          ])}
          controls={
            <Segmented
              label="Measure"
              value={metric}
              onChange={setMetric}
              options={[
                { value: 'volume', label: 'Volume' },
                { value: 'count', label: 'Payments' },
                { value: 'average', label: 'Avg per day' },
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
              label: KPI_WEEKDAYS_SHORT[d.weekday]!,
              title: KPI_WEEKDAYS[d.weekday]!,
              value: values[i]!,
              highlight: i === best,
              extra: [
                ['Payments', formatNumber(d.approved)],
                ['Average per day', money(avg(d), cur)],
              ],
            }))}
            ariaLabel={`${label} by day of the week.${bestName ? ` Best day: ${bestName}.` : ''}`}
          />
        </ChartBlock>

        <ChartBlock
          title="Top 5 days"
          caption="Five best individual days"
          columns={[{ header: 'Day' }, { header: 'Gross volume', align: 'right' }, { header: 'Approved payments', align: 'right' }]}
          rows={r.topDays.map((d) => [dayLong(d.date), money(d.gross, cur), formatNumber(d.approved)])}
        >
          <HBars
            ariaLabel="Five best individual days by volume"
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
