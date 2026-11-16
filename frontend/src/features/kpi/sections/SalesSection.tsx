import { useMemo, useState } from 'react';
import { kpiRatios, type KpiReport } from '@cashew/shared';
import { BarChart, ChartLegend, LineChart } from '../../../components/charts';
import { Segmented } from '../../../components/ui';
import { formatNumber, money } from '../../../lib/format';
import { dayLong, dayMs, dayShort, formatRate, trimZeros } from '../format';
import { ChartBlock, SectionCard } from '../parts';
import { t, tc } from '../../../i18n';

type View = 'bars' | 'cumulative';
const titleOf = (weekly: boolean, date: string) => (weekly ? t('Week of {date}', { date: dayLong(date) }) : dayLong(date));

/** Sales over time: volume per day (or week), a cumulative view, and approved vs rejected counts. */
export function SalesSection({ r }: { r: KpiReport }) {
  const [view, setView] = useState<View>('bars');
  const cur = r.currency;
  const weekly = r.granularity === 'week';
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
          [tc('count', 'Approved'), formatNumber(s.approved)],
          [tc('count', 'Rejected'), formatNumber(s.rejected)],
        ] as Array<[string, string]>,
      })),
    [r.series, weekly],
  );
  const counts = [
    { name: tc('count', 'Approved'), values: r.series.map((s) => s.approved), color: 'var(--s1)' },
    { name: tc('count', 'Rejected'), values: r.series.map((s) => s.rejected), color: 'var(--s2)' },
  ];
  const empty = r.totals.current.approved + r.totals.current.rejected === 0;
  const axis = (v: number) => trimZeros(money(Math.round(v), cur, { compact: true }));
  const total = money(r.totals.current.gross, cur);

  return (
    <SectionCard
      id="kpi-sales"
      title={t('Sales over time')}
      help={
        weekly
          ? t('Approved volume per week, and how many payments were approved or rejected. Newest week on the right.')
          : t('Approved volume per day, and how many payments were approved or rejected. Newest day on the right.')
      }
      empty={empty ? t('No payments in this period yet. Approved and rejected payments will show up here as they happen.') : null}
    >
      <ChartBlock
        title={weekly ? t('Volume per week') : t('Volume per day')}
        caption={weekly ? t('Sales per week') : t('Sales per day')}
        columns={[
          { header: weekly ? t('Week starting') : t('Day') },
          { header: t('Gross volume'), align: 'right' },
          { header: t('Fees'), align: 'right' },
          { header: t('Net volume'), align: 'right' },
          { header: tc('count', 'Approved'), align: 'right' },
          { header: tc('count', 'Rejected'), align: 'right' },
          { header: t('Approval rate'), align: 'right' },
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
            label={t('Volume view')}
            value={view}
            onChange={setView}
            options={[
              { value: 'bars', label: weekly ? t('Per week') : t('Per day') },
              { value: 'cumulative', label: t('Cumulative') },
            ]}
          />
        }
      >
        {view === 'bars' ? (
          <BarChart
            data={bars}
            height={230}
            valueLabel={t('Gross volume')}
            formatY={axis}
            ariaLabel={
              weekly
                ? t('Gross volume per week in {cur}, {from} to {to}. Total {total}.', {
                    cur,
                    from: dayLong(r.period.from),
                    to: dayLong(r.period.to),
                    total,
                  })
                : t('Gross volume per day in {cur}, {from} to {to}. Total {total}.', {
                    cur,
                    from: dayLong(r.period.from),
                    to: dayLong(r.period.to),
                    total,
                  })
            }
          />
        ) : (
          <LineChart
            x={x}
            height={230}
            series={[{ name: t('Cumulative gross volume'), values: cumulative, area: true }]}
            formatY={axis}
            formatX={(t) => dayShort(new Date(t).toISOString().slice(0, 10))}
            formatTitle={(t) => dayLong(new Date(t).toISOString().slice(0, 10))}
            ariaLabel={t('Cumulative gross volume in {cur}, reaching {total}.', { cur, total })}
          />
        )}
      </ChartBlock>

      <ChartBlock
        title={weekly ? t('Approved and rejected payments per week') : t('Approved and rejected payments per day')}
        caption={weekly ? t('Payment counts per week') : t('Payment counts per day')}
        columns={[
          { header: weekly ? t('Week starting') : t('Day') },
          { header: tc('count', 'Approved'), align: 'right' },
          { header: tc('count', 'Rejected'), align: 'right' },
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
          ariaLabel={
            weekly
              ? t('Approved and rejected payments per week. {approved} approved, {rejected} rejected.', {
                  approved: formatNumber(r.totals.current.approved),
                  rejected: formatNumber(r.totals.current.rejected),
                })
              : t('Approved and rejected payments per day. {approved} approved, {rejected} rejected.', {
                  approved: formatNumber(r.totals.current.approved),
                  rejected: formatNumber(r.totals.current.rejected),
                })
          }
        />
        <ChartLegend series={counts} />
      </ChartBlock>
    </SectionCard>
  );
}
