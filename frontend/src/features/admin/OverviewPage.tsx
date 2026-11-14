import { Link } from 'react-router-dom';
import { Card, CardHeader, PageHeader, Stat, Table } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatNumber, money } from '../../lib/format';
import { useOverview } from './api';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';

export function OverviewPage() {
  useAdminTitle('Overview');
  const { can } = useStaff();
  const q = useOverview();
  const d = q.data;
  const n = (v: number | undefined) => (v === undefined ? '' : formatNumber(v));

  return (
    <>
      <PageHeader title="Overview" subtitle="What needs attention, and how live volume looks right now." />
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load the overview" />
      ) : (
        <div className="stack">
          <section aria-label="Waiting for a decision" className="grid cols-3">
            <QueueCard
              label="Verifications waiting"
              value={n(d?.queues.verificationsPending)}
              loading={q.isPending}
              to={can('kyc:review') ? '/admin/verifications' : undefined}
              hint="Identity reviews in the queue"
            />
            <QueueCard
              label="Payout wallets in review"
              value={n(d?.queues.payoutAccountsInReview)}
              loading={q.isPending}
              to={can('payout_accounts:read') ? '/admin/payout-accounts' : undefined}
              hint="USDT wallets waiting for approval"
            />
            <QueueCard
              label="Withdrawals to send"
              value={n(d?.queues.withdrawalsOpen)}
              loading={q.isPending}
              to={can('payouts:read') ? '/admin/withdrawals' : undefined}
              hint="Live USDT withdrawals, pending or in transit"
            />
          </section>
          <section aria-label="Merchants" className="grid cols-4">
            <Stat label="Merchants" value={n(d?.merchants.total)} loading={q.isPending} />
            <Stat label="Verified merchants" value={n(d?.merchants.verified)} loading={q.isPending} />
            <Stat label="New in the last 7 days" value={n(d?.merchants.newLast7Days)} loading={q.isPending} />
            <Stat label="Blocked merchants" value={n(d?.merchants.blocked)} loading={q.isPending} />
          </section>
          <Card as="section" aria-label="Live volume">
            <CardHeader
              title="Live volume, last 30 days"
              subtitle="Succeeded live payments, before refunds. Amounts in each currency's own units."
            />
            {q.isPending ? (
              <div className="card-body muted">Loading…</div>
            ) : d && d.volume30d.length > 0 ? (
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
            ) : (
              <div className="card-body muted">No live payments in the last 30 days.</div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

function QueueCard({
  label,
  value,
  hint,
  to,
  loading,
}: {
  label: string;
  value: string;
  hint: string;
  to: string | undefined;
  loading: boolean;
}) {
  return (
    <div className="card stat adm-queue">
      <div className="stat-label">{label}</div>
      <div className="stat-value">
        {loading ? <span className="skeleton" style={{ width: 80, height: 28 }} aria-label="Loading" /> : value}
      </div>
      <div className="stat-foot">
        <span>{hint}</span>
        {to && (
          <Link to={to} className="adm-queue-link">
            Open queue →
          </Link>
        )}
      </div>
    </div>
  );
}
