import { Link, useParams } from 'react-router-dom';
import { type AdminPayoutAccountDto, type PaymentDto } from '@cashew/shared';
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
import { countryName } from '../../lib/countries';
import { rich, t, tn } from '../../i18n';
import { MethodCell } from '../payments/MethodLogo';
import { StatusBadge } from '../payments/meta';
import { useMerchant } from './api';
import { KeyValues, KycBadge, PayoutBadge, PendingBadges, Person } from './components';
import { AccountStatusCard } from './AccountStatusCard';
import { FaceRecheckCard } from './FaceRecheckCard';
import { PasswordResetAction } from './PasswordResetAction';
import { MerchantPayoutTerms } from './MerchantPayoutTerms';
import { MerchantPixOutCard } from './PixOutAdmin';
import { MerchantReserveCard } from './MerchantReserveCard';
import { PricingEditor } from './PricingEditor';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';
import { WalletAddressAction } from './WalletAddressAction';

export function payoutColumns(): Array<Column<AdminPayoutAccountDto>> {
  return [
    { key: 'name', header: t('Wallet'), cell: (a) => a.name },
    { key: 'label', header: t('Address'), cell: (a) => <span className="mono">{a.label}</span> },
    { key: 'status', header: t('Status'), cell: (a) => <PayoutBadge status={a.status} /> },
    { key: 'added', header: t('Added'), cell: (a) => <span className="nowrap">{formatDate(a.createdAt)}</span> },
    {
      key: 'reveal',
      header: <span className="sr-only">{t('Actions')}</span>,
      align: 'right',
      cell: (a) => <WalletAddressAction account={a} />,
    },
  ];
}

const paymentColumns = (): Array<Column<PaymentDto>> => [
  {
    key: 'amount',
    header: t('Amount'),
    align: 'right',
    className: 'num',
    cell: (p) => (
      <>
        {money(p.amount, p.currency)} <span className="muted">{p.currency}</span>
      </>
    ),
  },
  { key: 'status', header: t('Status'), cell: (p) => <StatusBadge status={p.status} /> },
  { key: 'method', header: t('Method'), cell: (p) => <MethodCell method={p.method} brand={p.cardBrand} /> },
  {
    key: 'mode',
    header: t('Mode'),
    cell: (p) => <Badge tone={p.mode === 'live' ? 'brand' : 'neutral'}>{p.mode === 'live' ? t('Live') : t('Test')}</Badge>,
  },
  { key: 'date', header: t('Date'), cell: (p) => <span className="nowrap">{formatDateTime(p.createdAt)}</span> },
];

export function MerchantDetailPage() {
  const { accountId = '' } = useParams();
  useAdminTitle(t('Merchant'));
  const { can } = useStaff();
  const q = useMerchant(accountId);

  if (q.isPending) return <PageSpinner label={t('Loading the merchant…')} />;
  if (q.isError) {
    const missing = isApiError(q.error) && q.error.status === 404;
    return missing ? (
      <EmptyState
        icon={null}
        title={t('Merchant not found')}
        description={t('This account does not exist.')}
        action={
          <LinkButton to="/admin/merchants" variant="primary">
            {t('Back to merchants')}
          </LinkButton>
        }
      />
    ) : (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title={t('We could not load this merchant')} />
    );
  }
  const m = q.data;
  const country = m.country ? countryName(m.country) : null;

  return (
    <>
      <PageHeader
        title={m.owner.name}
        subtitle={
          <>
            <span className="mono">{m.accountId}</span> · {t('signed up {date}', { date: formatDate(m.createdAt) })}
          </>
        }
        actions={
          <>
            {m.blockedAt && <Badge tone="bad">{t('Blocked')}</Badge>}
            <KycBadge status={m.kycStatus} />
            <PendingBadges pending={m.pending} />
            {can('chargebacks:read') && (
              <LinkButton to={`/admin/chargebacks?accountId=${encodeURIComponent(m.accountId)}`}>{t('Chargebacks')}</LinkButton>
            )}
            {can('kyc:review') && m.kycStatus === 'pending_review' && (
              <LinkButton to={`/admin/verifications/${encodeURIComponent(m.accountId)}`} variant="primary">
                {t('Review verification')}
              </LinkButton>
            )}
          </>
        }
      />
      <div className="adm-detail">
        <aside className="adm-detail-aside stack" aria-label={t('Summary')}>
          <AccountStatusCard merchant={m} />
          <FaceRecheckCard merchant={m} />
          <Card as="section" aria-label={t('Verification')}>
            <CardHeader title={t('Verification')} level={2} />
            <CardBody>
              <KeyValues
                items={[
                  { label: t('Status'), value: <KycBadge status={m.kycStatus} /> },
                  { label: t('Business type'), value: m.businessType ? t(humanize(m.businessType)) : null },
                  { label: t('Country'), value: country },
                  { label: t('Submitted'), value: m.kycSubmittedAt ? formatDateTime(m.kycSubmittedAt) : null },
                  { label: t('Reviewed'), value: m.kycReviewedAt ? formatDateTime(m.kycReviewedAt) : null },
                  { label: t('Rejection reason'), value: m.kycRejectionReason },
                ]}
              />
            </CardBody>
          </Card>
          <Card as="section" aria-label={t('Live figures')}>
            <CardHeader title={t('Live figures')} subtitle={t('Succeeded live payments and the ledger balance')} level={2} />
            {m.live.length === 0 ? (
              <CardBody>
                <p className="muted">{t('No live activity yet.')}</p>
              </CardBody>
            ) : (
              <CardBody>
                <div className="adm-live">
                  {m.live.map((l) => (
                    <KeyValues
                      key={l.currency}
                      items={[
                        {
                          label: t('{currency} volume', { currency: l.currency }),
                          value: `${money(l.volume, l.currency)} · ${tn(l.payments, '{n} payment', '{n} payments')}`,
                        },
                        { label: t('{currency} fees', { currency: l.currency }), value: money(l.fees, l.currency) },
                        { label: t('{currency} balance', { currency: l.currency }), value: money(l.balance, l.currency) },
                      ]}
                    />
                  ))}
                </div>
              </CardBody>
            )}
          </Card>
        </aside>
        <div className="adm-detail-main stack">
          <Card as="section" aria-label={t('People')}>
            <CardHeader title={t('People')} subtitle={t('Everyone who can sign in to this account')} level={2} />
            <div className="adm-people">
              {m.users.map((u) => (
                <div key={u.userId} className="adm-person">
                  <Person name={u.name} email={u.email} />
                  <span className="muted small">{u.phone}</span>
                  <span className="row wrap">
                    <Badge tone={u.emailVerified ? 'good' : 'warn'}>
                      {u.emailVerified ? t('E-mail verified') : t('E-mail not verified')}
                    </Badge>
                    <Badge tone={u.mfaEnabled ? 'good' : 'neutral'}>{u.mfaEnabled ? t('Two-step on') : t('Two-step off')}</Badge>
                  </span>
                  <span className="muted small">
                    {u.lastLoginAt ? t('Last sign-in {date}', { date: formatDateTime(u.lastLoginAt) }) : t('Never signed in')}
                  </span>
                  {can('merchants:reset_password') && (
                    <span className="adm-person-actions">
                      <PasswordResetAction accountId={m.accountId} user={u} />
                    </span>
                  )}
                </div>
              ))}
            </div>
          </Card>

          <section aria-label={t('Payout wallets')} className="stack stack-2">
            <h2 className="adm-h2">{t('Payout wallets')}</h2>
            <DataTable
              caption={t('Payout wallets of this merchant')}
              columns={payoutColumns()}
              rows={m.payoutAccounts}
              rowKey={(a) => a.id}
              empty={<EmptyState icon={null} title={t('No payout wallets')} />}
            />
            {can('payout_accounts:read') && m.payoutAccounts.some((a) => a.status === 'in_review') && (
              <p className="muted small">
                {rich('One is waiting for a decision: <link>open the payout wallets queue</link>.', {
                  link: (c) => <Link to="/admin/payout-accounts">{c}</Link>,
                })}
              </p>
            )}
          </section>

          {can('fees:read') && (
            <section aria-label={t('Pricing')} className="stack stack-2">
              <h2 className="adm-h2">{t('Pricing')}</h2>
              <PricingEditor accountId={m.accountId} />
            </section>
          )}

          {can('payouts:read') && (
            <section aria-label={t('Withdrawal terms')} className="stack stack-2">
              <h2 className="adm-h2">{t('Withdrawals')}</h2>
              <MerchantPayoutTerms accountId={m.accountId} />
            </section>
          )}

          {can('payouts:read') && (
            <section aria-label={t('PIX OUT')} className="stack stack-2">
              <h2 className="adm-h2">{t('PIX OUT')}</h2>
              <MerchantPixOutCard accountId={m.accountId} />
            </section>
          )}

          {can('reserves:read') && (
            <section aria-label={t('Reserve')} className="stack stack-2">
              <h2 className="adm-h2">{t('Reserve')}</h2>
              <MerchantReserveCard accountId={m.accountId} merchantName={m.owner.name} />
            </section>
          )}

          <section aria-label={t('Recent payments')} className="stack stack-2">
            <h2 className="adm-h2">{t('Recent payments')}</h2>
            <DataTable
              caption={t('Recent payments of this merchant')}
              columns={paymentColumns()}
              rows={m.recentPayments}
              rowKey={(p) => p.id}
              empty={<EmptyState icon={null} title={t('No payments yet')} />}
            />
          </section>

          <section aria-label={t('Recent activity')} className="stack stack-2">
            <h2 className="adm-h2">{t('Recent activity')}</h2>
            <DataTable
              caption={t('Recent security activity of this merchant')}
              columns={[
                { key: 'type', header: t('Event'), cell: (a) => <span className="mono">{a.type}</span> },
                { key: 'ts', header: t('When'), cell: (a) => <span className="nowrap">{formatDateTime(a.ts)}</span> },
                { key: 'ip', header: t('IP address'), cell: (a) => a.ip ?? '—' },
              ]}
              rows={m.recentActivity}
              rowKey={(a) => String(a.id)}
              empty={<EmptyState icon={null} title={t('No recorded activity')} />}
            />
          </section>
        </div>
      </div>
    </>
  );
}
