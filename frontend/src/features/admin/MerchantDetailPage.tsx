import { Link, useParams } from 'react-router-dom';
import { COUNTRIES, type AdminPayoutAccountDto, type PaymentDto } from '@cashew/shared';
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  DataTable,
  EmptyState,
  LinkButton,
  PageHeader,
  PageSpinner,
  type Column,
} from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatDate, formatDateTime, humanize, money } from '../../lib/format';
import { isApiError } from '../../lib/api';
import { MethodCell } from '../payments/MethodLogo';
import { StatusBadge } from '../payments/meta';
import { useMerchant } from './api';
import { KeyValues, KycBadge, PayoutBadge, Person } from './components';
import { AccountStatusCard } from './AccountStatusCard';
import { MerchantPayoutTerms } from './MerchantPayoutTerms';
import { MerchantReserveCard } from './MerchantReserveCard';
import { PricingEditor } from './PricingEditor';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';

export function payoutColumns(): Array<Column<AdminPayoutAccountDto>> {
  return [
    { key: 'name', header: 'Wallet', cell: (a) => a.name },
    { key: 'label', header: 'Address', cell: (a) => <span className="mono">{a.label}</span> },
    { key: 'status', header: 'Status', cell: (a) => <PayoutBadge status={a.status} /> },
    { key: 'added', header: 'Added', cell: (a) => <span className="nowrap">{formatDate(a.createdAt)}</span> },
  ];
}

const paymentColumns: Array<Column<PaymentDto>> = [
  {
    key: 'amount',
    header: 'Amount',
    align: 'right',
    className: 'num',
    cell: (p) => (
      <>
        {money(p.amount, p.currency)} <span className="muted">{p.currency}</span>
      </>
    ),
  },
  { key: 'status', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
  { key: 'method', header: 'Method', cell: (p) => <MethodCell method={p.method} brand={p.cardBrand} /> },
  { key: 'mode', header: 'Mode', cell: (p) => <Badge tone={p.mode === 'live' ? 'brand' : 'neutral'}>{humanize(p.mode)}</Badge> },
  { key: 'date', header: 'Date', cell: (p) => <span className="nowrap">{formatDateTime(p.createdAt)}</span> },
];

export function MerchantDetailPage() {
  const { accountId = '' } = useParams();
  useAdminTitle('Merchant');
  const { can } = useStaff();
  const q = useMerchant(accountId);

  if (q.isPending) return <PageSpinner label="Loading the merchant…" />;
  if (q.isError) {
    const missing = isApiError(q.error) && q.error.status === 404;
    return missing ? (
      <EmptyState
        icon={null}
        title="Merchant not found"
        description="This account does not exist."
        action={
          <LinkButton to="/admin/merchants" variant="primary">
            Back to merchants
          </LinkButton>
        }
      />
    ) : (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load this merchant" />
    );
  }
  const m = q.data;
  const country = m.country ? ((COUNTRIES as Record<string, string>)[m.country] ?? m.country) : null;

  return (
    <>
      <PageHeader
        title={m.owner.name}
        subtitle={
          <>
            <span className="mono">{m.accountId}</span> · signed up {formatDate(m.createdAt)}
          </>
        }
        actions={
          <>
            {m.blockedAt && <Badge tone="bad">Blocked</Badge>}
            <KycBadge status={m.kycStatus} />
            {can('chargebacks:read') && (
              <LinkButton to={`/admin/chargebacks?accountId=${encodeURIComponent(m.accountId)}`}>Chargebacks</LinkButton>
            )}
            {can('kyc:review') && m.kycStatus === 'pending_review' && (
              <LinkButton to={`/admin/verifications/${encodeURIComponent(m.accountId)}`} variant="primary">
                Review verification
              </LinkButton>
            )}
          </>
        }
      />
      <div className="adm-detail">
        <aside className="adm-detail-aside stack" aria-label="Summary">
          <AccountStatusCard merchant={m} />
          <Card as="section" aria-label="Verification">
            <CardHeader title="Verification" level={2} />
            <CardBody>
              <KeyValues
                items={[
                  { label: 'Status', value: <KycBadge status={m.kycStatus} /> },
                  { label: 'Business type', value: m.businessType ? humanize(m.businessType) : null },
                  { label: 'Country', value: country },
                  { label: 'Submitted', value: m.kycSubmittedAt ? formatDateTime(m.kycSubmittedAt) : null },
                  { label: 'Reviewed', value: m.kycReviewedAt ? formatDateTime(m.kycReviewedAt) : null },
                  { label: 'Rejection reason', value: m.kycRejectionReason },
                ]}
              />
            </CardBody>
          </Card>
          <Card as="section" aria-label="Live figures">
            <CardHeader title="Live figures" subtitle="Succeeded live payments and the ledger balance" level={2} />
            {m.live.length === 0 ? (
              <CardBody>
                <p className="muted">No live activity yet.</p>
              </CardBody>
            ) : (
              <CardBody>
                <div className="adm-live">
                  {m.live.map((l) => (
                    <KeyValues
                      key={l.currency}
                      items={[
                        { label: `${l.currency} volume`, value: `${money(l.volume, l.currency)} · ${l.payments} payments` },
                        { label: `${l.currency} fees`, value: money(l.fees, l.currency) },
                        { label: `${l.currency} balance`, value: money(l.balance, l.currency) },
                      ]}
                    />
                  ))}
                </div>
              </CardBody>
            )}
          </Card>
        </aside>
        <div className="adm-detail-main stack">
          <Card as="section" aria-label="People">
            <CardHeader title="People" subtitle="Everyone who can sign in to this account" level={2} />
            <div className="adm-people">
              {m.users.map((u) => (
                <div key={u.userId} className="adm-person">
                  <Person name={u.name} email={u.email} />
                  <span className="muted small">{u.phone}</span>
                  <span className="row wrap">
                    <Badge tone={u.emailVerified ? 'good' : 'warn'}>{u.emailVerified ? 'E-mail verified' : 'E-mail not verified'}</Badge>
                    <Badge tone={u.mfaEnabled ? 'good' : 'neutral'}>{u.mfaEnabled ? 'Two-step on' : 'Two-step off'}</Badge>
                  </span>
                  <span className="muted small">{u.lastLoginAt ? `Last sign-in ${formatDateTime(u.lastLoginAt)}` : 'Never signed in'}</span>
                </div>
              ))}
            </div>
          </Card>

          <section aria-label="Payout wallets" className="stack stack-2">
            <h2 className="adm-h2">Payout wallets</h2>
            <DataTable
              caption="Payout wallets of this merchant"
              columns={payoutColumns()}
              rows={m.payoutAccounts}
              rowKey={(a) => a.id}
              empty={<EmptyState icon={null} title="No payout wallets" />}
            />
            {can('payout_accounts:read') && m.payoutAccounts.some((a) => a.status === 'in_review') && (
              <p className="muted small">
                One is waiting for a decision: <Link to="/admin/payout-accounts">open the payout wallets queue</Link>.
              </p>
            )}
          </section>

          {can('fees:read') && (
            <section aria-label="Pricing" className="stack stack-2">
              <h2 className="adm-h2">Pricing</h2>
              <PricingEditor accountId={m.accountId} />
            </section>
          )}

          {can('payouts:read') && (
            <section aria-label="Withdrawal terms" className="stack stack-2">
              <h2 className="adm-h2">Withdrawals</h2>
              <MerchantPayoutTerms accountId={m.accountId} />
            </section>
          )}

          {can('reserves:read') && (
            <section aria-label="Reserve" className="stack stack-2">
              <h2 className="adm-h2">Reserve</h2>
              <MerchantReserveCard accountId={m.accountId} merchantName={m.owner.name} />
            </section>
          )}

          <section aria-label="Recent payments" className="stack stack-2">
            <h2 className="adm-h2">Recent payments</h2>
            <DataTable
              caption="Recent payments of this merchant"
              columns={paymentColumns}
              rows={m.recentPayments}
              rowKey={(p) => p.id}
              empty={<EmptyState icon={null} title="No payments yet" />}
            />
          </section>

          <section aria-label="Recent activity" className="stack stack-2">
            <h2 className="adm-h2">Recent activity</h2>
            <DataTable
              caption="Recent security activity of this merchant"
              columns={[
                { key: 'type', header: 'Event', cell: (a) => <span className="mono">{a.type}</span> },
                { key: 'ts', header: 'When', cell: (a) => <span className="nowrap">{formatDateTime(a.ts)}</span> },
                { key: 'ip', header: 'IP address', cell: (a) => a.ip ?? '—' },
              ]}
              rows={m.recentActivity}
              rowKey={(a) => String(a.id)}
              empty={<EmptyState icon={null} title="No recorded activity" />}
            />
          </section>
        </div>
      </div>
    </>
  );
}
