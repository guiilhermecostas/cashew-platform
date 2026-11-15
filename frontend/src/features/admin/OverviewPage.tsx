import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CURRENCIES, type AdminAuditEventDto, type AdminOverviewDto, type Currency } from '@cashew/shared';
import { ChartLegend, LineChart } from '../../components/charts';
import { Card, PageHeader, Segmented, Skeleton, Table } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatDateTime, formatNumber, formatRelative, money } from '../../lib/format';
import { useAudit, useOverview } from './api';
import { KpiTile } from './components';
import { useAdminTitle } from './hooks';
import { eventLabel } from './labels';
import { useStaff } from './session';
import '../home/home.css';

const DAY = 86_400_000;
const utcDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const utcLong = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const trimZeros = (s: string) => s.replace(/\.0+(?=\D|$)/, '');

/** The last 30 UTC days (today included), one point per day, zero where nothing was paid. */
function dailySeries(d: AdminOverviewDto, currency: Currency) {
  const byDay = new Map(d.series30d.filter((s) => s.currency === currency).map((s) => [s.date, s.amount]));
  const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
  const x = Array.from({ length: 30 }, (_, i) => today - (29 - i) * DAY);
  return { x, values: x.map((t) => byDay.get(new Date(t).toISOString().slice(0, 10)) ?? 0) };
}

function VolumeCard({ d, loading }: { d: AdminOverviewDto | undefined; loading: boolean }) {
  const [picked, setPicked] = useState<Currency | null>(null);
  // Open on the currency that has the most volume: the quiet one is one click away.
  const best = useMemo(() => (d ? ([...d.volume30d].sort((a, b) => b.amount - a.amount)[0]?.currency ?? 'USD') : 'USD'), [d]);
  const currency = picked ?? best;
  const line = d ? dailySeries(d, currency) : null;
  const series = line ? [{ name: 'Live volume', values: line.values, area: true }] : [];
  const hasData = !!d && d.volume30d.some((v) => v.currency === currency && v.payments > 0);
  return (
    <Card as="section" aria-label="Live volume" className="tx-card adm-volume">
      <div className="tx-head">
        <div>
          <h2>Live volume, last 30 days</h2>
          <p className="card-sub">Succeeded live payments, before refunds. Amounts in each currency&apos;s own units.</p>
        </div>
        <div className="row">
          {hasData && <ChartLegend series={series} />}
          <Segmented label="Currency" value={currency} onChange={setPicked} options={CURRENCIES.map((c) => ({ value: c, label: c }))} />
        </div>
      </div>
      <div className="tx-body">
        {loading || !line ? (
          <Skeleton height={200} />
        ) : hasData ? (
          <LineChart
            x={line.x}
            series={series}
            height={200}
            ariaLabel={`Live volume per day in ${currency}, last 30 days. See the table below for the totals.`}
            formatX={(t) => utcDay.format(t)}
            formatTitle={(t) => utcLong.format(t)}
            formatY={(v) => trimZeros(money(Math.round(v), currency, { compact: true }))}
            formatValue={(v) => money(Math.round(v), currency)}
            minimal
          />
        ) : (
          <p className="muted adm-volume-empty">No live payments in {currency} in the last 30 days.</p>
        )}
      </div>
      {d && d.volume30d.length > 0 && (
        <Table caption="Live volume in the last 30 days, per currency">
          <thead>
            <tr>
              <th scope="col">Currency</th>
              <th scope="col" className="right">
                Payments
              </th>
              <th scope="col" className="right">
                Volume
              </th>
              <th scope="col" className="right">
                Fees
              </th>
            </tr>
          </thead>
          <tbody>
            {d.volume30d.map((v) => (
              <tr key={v.currency}>
                <th scope="row">{v.currency}</th>
                <td className="right num">{formatNumber(v.payments)}</td>
                <td className="right num">{money(v.amount, v.currency)}</td>
                <td className="right num">{money(v.fees, v.currency)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

/** The latest events of the audit trail, for members who may read it. Event names only: never a person or an address. */
function ActivityCard() {
  const q = useAudit({ limit: 7 });
  const rows: AdminAuditEventDto[] = q.data?.pages[0]?.data ?? [];
  return (
    <Card as="section" aria-label="Recent activity" className="tx-card adm-activity">
      <div className="tx-head">
        <div>
          <h2>Recent activity</h2>
          <p className="card-sub">The latest events in the audit log.</p>
        </div>
        <Link to="/admin/audit" className="adm-queue-link">
          View all
        </Link>
      </div>
      {q.isPending ? (
        <div className="tx-body">
          <Skeleton height={14} />
          <Skeleton height={14} width="80%" />
          <Skeleton height={14} width="60%" />
        </div>
      ) : q.isError ? (
        <p className="muted small adm-activity-empty">The audit log could not be loaded.</p>
      ) : rows.length === 0 ? (
        <p className="muted small adm-activity-empty">Nothing has been recorded yet.</p>
      ) : (
        <ol className="adm-activity-list">
          {rows.map((e) => (
            <li key={e.id}>
              <span className="adm-activity-what">{eventLabel(e.type)}</span>
              <time dateTime={e.ts} title={formatDateTime(e.ts)} className="muted small">
                {formatRelative(e.ts)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export function OverviewPage() {
  useAdminTitle('Overview');
  const { can } = useStaff();
  const q = useOverview();
  const d = q.data;
  const n = (v: number | undefined) => (v === undefined ? '' : formatNumber(v));
  const verifiedShare = d && d.merchants.total > 0 ? Math.round((d.merchants.verified / d.merchants.total) * 100) : null;

  return (
    <>
      <PageHeader title="Overview" subtitle="What needs attention, and how live volume looks right now." />
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load the overview" />
      ) : (
        <div className="adm-page">
          <section aria-label="Waiting for a decision" className="adm-tiles adm-tiles-3">
            <KpiTile
              label="Verifications waiting"
              value={n(d?.queues.verificationsPending)}
              loading={q.isPending}
              caption="Identity reviews in the queue"
              to={can('kyc:review') ? '/admin/verifications' : undefined}
              emphasis={!!d && d.queues.verificationsPending > 0}
            />
            <KpiTile
              label="Payout wallets in review"
              value={n(d?.queues.payoutAccountsInReview)}
              loading={q.isPending}
              caption="USDT wallets waiting for approval"
              to={can('payout_accounts:read') ? '/admin/payout-accounts' : undefined}
              emphasis={!!d && d.queues.payoutAccountsInReview > 0}
            />
            <KpiTile
              label="Withdrawals to send"
              value={n(d?.queues.withdrawalsOpen)}
              loading={q.isPending}
              caption="Live USDT withdrawals, pending or in transit"
              to={can('payouts:read') ? '/admin/withdrawals' : undefined}
              emphasis={!!d && d.queues.withdrawalsOpen > 0}
            />
          </section>
          <section aria-label="Merchants" className="adm-tiles adm-tiles-4">
            <KpiTile label="Merchants" value={n(d?.merchants.total)} loading={q.isPending} caption="Accounts created" />
            <KpiTile
              label="Verified merchants"
              value={n(d?.merchants.verified)}
              loading={q.isPending}
              chip={verifiedShare === null ? undefined : `${verifiedShare}% of all`}
              caption="Identity approved"
            />
            <KpiTile
              label="New in the last 7 days"
              value={n(d?.merchants.newLast7Days)}
              loading={q.isPending}
              chip={d && d.merchants.newLast7Days > 0 ? { tone: 'up', text: 'New' } : undefined}
              caption="Sign-ups this week"
            />
            <KpiTile
              label="Blocked merchants"
              value={n(d?.merchants.blocked)}
              loading={q.isPending}
              chip={d && d.merchants.blocked > 0 ? { tone: 'down', text: 'Blocked' } : undefined}
              caption="Cannot withdraw or use the API"
            />
          </section>
          <div className={can('audit:read') ? 'adm-split' : undefined}>
            <VolumeCard d={d} loading={q.isPending} />
            {can('audit:read') && <ActivityCard />}
          </div>
        </div>
      )}
    </>
  );
}
