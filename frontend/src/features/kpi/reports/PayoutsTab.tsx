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

const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

function PayoutsView({ r }: { r: KpiPayoutsReport }) {
  const cur = r.meta.currency;
  const t = r.totals.current;
  const p = r.totals.previous;
  const against = againstText(r.meta);
  const empty = t.count === 0 && r.byStatus.every((s) => s.count === 0) ? 'No withdrawals in this period.' : null;
  const networks: BreakdownRow[] = r.byNetwork.map((n) => ({
    key: n.network,
    label: networkName(n.network),
    value: n.gross,
    display: `${money(n.gross, cur)} · ${share(n.gross, t.gross)}`,
    cells: [formatNumber(n.count), money(n.gross, cur), money(n.fee, 'USD'), usdt(n.usdt)],
  }));
  const bal = r.balance.series;
  const balSeries = [
    { name: 'Available', values: bal.map((b) => b.available), area: true },
    { name: 'Still settling', values: bal.map((b) => b.pending), dashed: true },
  ];
  return (
    <>
      <div className="kpi-tiles">
        <Tile
          label="Withdrawn"
          value={money(t.gross, cur)}
          delta={p ? percentDelta(t.gross, p.gross, 'none', against) : undefined}
          caption="Taken from your balance"
        />
        <Tile label="USDT sent" value={usdt(t.paidUsdt)} caption="Paid out in the period" />
        <Tile
          label="Withdrawal fees"
          value={money(t.fee, 'USD')}
          delta={p ? percentDelta(t.fee, p.fee, 'down', against) : undefined}
          caption="Charged in US dollars"
        />
        <Tile label="Waiting" value={money(t.pendingGross, cur)} caption="Pending or on its way" />
        <Tile label="Time to paid" value={formatDuration(t.averageHoursToPaid)} caption="Average, once paid" />
      </div>
      <SectionCard
        id="kpi-out-trend"
        title="Withdrawals over time"
        help="Requested withdrawals per bucket. Failed and canceled ones came back to your balance and are not counted."
        empty={empty}
      >
        <TrendBlock
          title="Withdrawn"
          caption="Withdrawals over time"
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          metric={{ name: 'Withdrawn', get: (x) => x.gross, format: axisMoney(cur) }}
          extra={[
            { header: 'Withdrawals', get: (x) => formatNumber(x.count) },
            { header: 'USDT', get: (x) => usdt(x.usdt) },
          ]}
          height={190}
        />
      </SectionCard>
      <SectionCard id="kpi-out-status" title="By status" help="Every withdrawal of the period, with the status it has now." empty={empty}>
        <div className="table-wrap">
          <table className="table kpi-table">
            <caption className="sr-only">Withdrawals by status</caption>
            <thead>
              <tr>
                <th scope="col">Status</th>
                <th scope="col" className="right">
                  Withdrawals
                </th>
                <th scope="col" className="right">
                  Amount
                </th>
                <th scope="col" className="right">
                  USDT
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
        title="By network"
        help="Where the USDT was (or will be) sent."
        empty={networks.length === 0 ? 'No withdrawals in this period.' : null}
      >
        <BreakdownBlock
          title="Network"
          caption="Withdrawals by network"
          first="Network"
          columns={[
            { header: 'Withdrawals', align: 'right' },
            { header: 'Amount', align: 'right' },
            { header: 'Fees (USD)', align: 'right' },
            { header: 'USDT', align: 'right' },
          ]}
          rows={networks}
        />
      </SectionCard>
      <SectionCard
        id="kpi-out-balance"
        title="Balance over time"
        help={`Your ${cur} balance at the end of each bucket: what you could withdraw, and what was still settling. Now: ${money(r.balance.available, cur)} available, ${money(r.balance.pending, cur)} settling.`}
      >
        <ChartBlock
          caption="Balance over time"
          columns={[
            { header: r.meta.bucket === 'day' ? 'Day' : r.meta.bucket === 'week' ? 'Week starting' : 'Month' },
            { header: 'Available', align: 'right' },
            { header: 'Still settling', align: 'right' },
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
            ariaLabel={`Balance in ${cur} over time. Available now ${money(r.balance.available, cur)}.`}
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
