import { PAYOUT_STATUSES, type KpiPayoutsReport } from '@cashew/shared';
import { ChartLegend, LineChart } from '../../../components/charts';
import { formatNumber, money } from '../../../lib/format';
import { PayoutStatusBadge } from '../../balances/PayoutStatus';
import { dayLong, dayMs, formatDuration, percentDelta } from '../format';
import { ChartBlock, SectionCard, Tile, share } from '../parts';
import {
  BreakdownBlock,
  TrendBlock,
  againstText,
  axisMoney,
  bucketLabel,
  bucketTitle,
  networkName,
  usdt,
  type BreakdownRow,
} from '../reportParts';
import { ReportFrame } from '../ReportFrame';
import { useKpiReport } from '../reportApi';
import { useKpiFilters } from '../useKpiFilters';
import { t } from '../../../i18n';

const isoDay = (tot: number) => new Date(tot).toISOString().slice(0, 10);

function PayoutsView({ r }: { r: KpiPayoutsReport }) {
  const cur = r.meta.currency;
  const tot = r.totals.current;
  const p = r.totals.previous;
  const against = againstText(r.meta);
  const empty = tot.count === 0 && r.byStatus.every((s) => s.count === 0) ? t('No withdrawals in this period.') : null;
  const networks: BreakdownRow[] = r.byNetwork.map((n) => ({
    key: n.network,
    label: networkName(n.network),
    value: n.gross,
    display: `${money(n.gross, cur)} · ${share(n.gross, tot.gross)}`,
    cells: [formatNumber(n.count), money(n.gross, cur), money(n.fee, 'USD'), usdt(n.usdt)],
  }));
  const bal = r.balance.series;
  const balSeries = [
    { name: t('Available'), values: bal.map((b) => b.available), area: true },
    { name: t('Still settling'), values: bal.map((b) => b.pending), dashed: true },
  ];
  return (
    <>
      <div className="kpi-tiles">
        <Tile
          label={t('Withdrawn')}
          value={money(tot.gross, cur)}
          delta={p ? percentDelta(tot.gross, p.gross, 'none', against) : undefined}
          caption={t('Taken from your balance')}
        />
        <Tile label={t('USDT sent')} value={usdt(tot.paidUsdt)} caption={t('Paid out in the period')} />
        <Tile
          label={t('Withdrawal fees')}
          value={money(tot.fee, 'USD')}
          delta={p ? percentDelta(tot.fee, p.fee, 'down', against) : undefined}
          caption={t('Charged in US dollars')}
        />
        <Tile label={t('Waiting')} value={money(tot.pendingGross, cur)} caption={t('Pending or on its way')} />
        <Tile label={t('Time to paid')} value={formatDuration(tot.averageHoursToPaid)} caption={t('Average, once paid')} />
      </div>
      <SectionCard
        id="kpi-out-trend"
        title={t('Withdrawals over time')}
        help={t('Requested withdrawals per bucket. Failed and canceled ones came back to your balance and are not counted.')}
        empty={empty}
      >
        <TrendBlock
          title={t('Withdrawn')}
          caption={t('Withdrawals over time')}
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          metric={{ name: t('Withdrawn'), get: (x) => x.gross, format: axisMoney(cur) }}
          extra={[
            { header: t('Withdrawals'), get: (x) => formatNumber(x.count) },
            { header: t('USDT'), get: (x) => usdt(x.usdt) },
          ]}
          height={190}
        />
      </SectionCard>
      <SectionCard
        id="kpi-out-status"
        title={t('By status')}
        help={t('Every withdrawal of the period, with the status it has now.')}
        empty={empty}
      >
        <div className="table-wrap">
          <table className="table kpi-table">
            <caption className="sr-only">{t('Withdrawals by status')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('Status')}</th>
                <th scope="col" className="right">
                  {t('Withdrawals')}
                </th>
                <th scope="col" className="right">
                  {t('Amount')}
                </th>
                <th scope="col" className="right">
                  {t('USDT')}
                </th>
              </tr>
            </thead>
            <tbody>
              {PAYOUT_STATUSES.map((s) => {
                const x = r.byStatus.find((b) => b.status === s);
                return (
                  <tr key={s}>
                    <td>
                      <PayoutStatusBadge status={s} />
                    </td>
                    <td className="right num">{formatNumber(x?.count ?? 0)}</td>
                    <td className="right num">{money(x?.gross ?? 0, cur)}</td>
                    <td className="right num">{usdt(x?.usdt ?? 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SectionCard>
      <SectionCard
        id="kpi-out-network"
        title={t('By network')}
        help={t('Where the USDT was (or will be) sent.')}
        empty={networks.length === 0 ? t('No withdrawals in this period.') : null}
      >
        <BreakdownBlock
          title={t('Network')}
          caption={t('Withdrawals by network')}
          first="Network"
          columns={[
            { header: t('Withdrawals'), align: 'right' },
            { header: t('Amount'), align: 'right' },
            { header: t('Fees (USD)'), align: 'right' },
            { header: t('USDT'), align: 'right' },
          ]}
          rows={networks}
        />
      </SectionCard>
      <SectionCard
        id="kpi-out-balance"
        title={t('Balance over time')}
        help={t(
          'Your {cur} balance at the end of each bucket: what you could withdraw, and what was still settling. Now: {available} available, {pending} settling.',
          {
            cur,
            available: money(r.balance.available, cur),
            pending: money(r.balance.pending, cur),
          },
        )}
      >
        <ChartBlock
          caption={t('Balance over time')}
          columns={[
            { header: r.meta.bucket === 'day' ? t('Day') : r.meta.bucket === 'week' ? t('Week starting') : t('Month') },
            { header: t('Available'), align: 'right' },
            { header: t('Still settling'), align: 'right' },
          ]}
          rows={bal.map((b) => [bucketTitle(r.meta.bucket, b.date), money(b.available, cur), money(b.pending, cur)])}
        >
          <LineChart
            x={bal.map((b) => dayMs(b.date))}
            height={200}
            series={balSeries}
            formatY={axisMoney(cur)}
            formatX={(x) => bucketLabel(r.meta.bucket, isoDay(x))}
            formatTitle={(x) => dayLong(isoDay(x))}
            ariaLabel={t('Balance in {cur} over time. Available now {available}.', { cur, available: money(r.balance.available, cur) })}
          />
          <ChartLegend series={balSeries} />
        </ChartBlock>
      </SectionCard>
    </>
  );
}

export function PayoutsTab() {
  const { query } = useKpiFilters();
  const q = useKpiReport('payouts', query);
  return (
    <ReportFrame topic="payouts" query={query} q={q}>
      {(r) => <PayoutsView r={r} />}
    </ReportFrame>
  );
}
