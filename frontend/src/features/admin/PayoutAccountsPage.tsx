import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  PAYOUT_NETWORKS,
  PAYOUT_NETWORK_META,
  isPayoutNetwork,
  type AdminPayoutAccountDto,
  type PayoutAccountStatus,
  type PayoutNetwork,
} from '@cashew/shared';
import { Button, EmptyState, PageHeader, Select, Tabs, Tooltip, type Column } from '../../components/ui';
import { formatDate } from '../../lib/format';
import { msg, t } from '../../i18n';
import { ADMIN_KEY, approvePayoutAccount, rejectPayoutAccount, usePayoutAccounts } from './api';
import { KycBadge, NothingFound, PagedTable, PayoutBadge, Person, SearchField, StaffActionDialog } from './components';
import { KYC_LABEL } from './labels';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';
import { WalletAddressAction } from './WalletAddressAction';

const TABS: Array<{ id: PayoutAccountStatus; label: string }> = [
  { id: 'in_review', label: msg('In review') },
  { id: 'approved', label: msg('Approved') },
  { id: 'rejected', label: msg('Rejected') },
];

type Pending = { kind: 'approve' | 'reject'; account: AdminPayoutAccountDto } | null;

export function PayoutAccountsPage() {
  useAdminTitle(t('Payout wallets'));
  const { can } = useStaff();
  const qc = useQueryClient();
  const [status, setStatus] = useState<PayoutAccountStatus>('in_review');
  // '' = everything, a network = the wallets of that network, 'pix' = the Pix keys (ADR-0034)
  const [network, setNetwork] = useState<PayoutNetwork | 'pix' | ''>('');
  const [q, setQ] = useState('');
  const [pending, setPending] = useState<Pending>(null);
  const query = usePayoutAccounts({
    status,
    limit: 25,
    ...(network === 'pix' ? { kind: 'pix' as const } : network ? { network } : {}),
    ...(q ? { q } : {}),
  });
  const mayReview = can('payout_accounts:review');
  const done = () => qc.invalidateQueries({ queryKey: [ADMIN_KEY] });

  const columns: Array<Column<AdminPayoutAccountDto>> = [
    { key: 'network', header: t('Network'), cell: (a) => (a.network ? PAYOUT_NETWORK_META[a.network].label : t('Pix key')) },
    {
      key: 'account',
      header: t('Wallet'),
      cell: (a) => (
        <div className="adm-cell">
          <span className="trunc">{a.name}</span>
          <span className="muted small mono trunc">{a.label}</span>
        </div>
      ),
    },
    {
      key: 'merchant',
      header: t('Merchant'),
      cell: (a) => (
        <Link
          to={`/admin/merchants/${encodeURIComponent(a.accountId)}`}
          className="adm-link"
          aria-label={t('Open merchant {name}', { name: a.owner.name })}
        >
          <Person name={a.owner.name} email={a.owner.email} />
        </Link>
      ),
    },
    { key: 'kyc', header: t('Merchant verification'), cell: (a) => <KycBadge status={a.kycStatus} /> },
    { key: 'status', header: t('Status'), cell: (a) => <PayoutBadge status={a.status} /> },
    { key: 'added', header: t('Added'), cell: (a) => <span className="nowrap">{formatDate(a.createdAt)}</span> },
    ...(status === 'approved'
      ? [
          {
            key: 'reveal',
            header: <span className="sr-only">{t('Actions')}</span>,
            align: 'right',
            cell: (a: AdminPayoutAccountDto) => <WalletAddressAction account={a} />,
          } satisfies Column<AdminPayoutAccountDto>,
        ]
      : []),
    ...(status === 'in_review'
      ? []
      : [
          {
            key: 'review',
            header: t('Decision'),
            cell: (a: AdminPayoutAccountDto) => (
              <div className="adm-cell">
                <span className="trunc">{a.reviewedBy ?? '—'}</span>
                <span className="muted small trunc">{a.rejectionReason ?? (a.reviewedAt ? formatDate(a.reviewedAt) : '')}</span>
              </div>
            ),
          } satisfies Column<AdminPayoutAccountDto>,
        ]),
    ...(status === 'in_review' && mayReview
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">{t('Decision')}</span>,
            align: 'right',
            cell: (a: AdminPayoutAccountDto) => {
              const blocked = a.kycStatus !== 'approved';
              const approve = (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={blocked}
                  onClick={() => setPending({ kind: 'approve', account: a })}
                  aria-label={t('Approve account {label}', { label: a.label })}
                >
                  {t('Approve')}
                </Button>
              );
              return (
                <div className="row end">
                  <Button
                    size="sm"
                    onClick={() => setPending({ kind: 'reject', account: a })}
                    aria-label={t('Reject account {label}', { label: a.label })}
                  >
                    {t('Reject')}
                  </Button>
                  {blocked ? (
                    <Tooltip
                      content={t("The merchant's identity verification is {status}. Approve it first.", {
                        status: t(KYC_LABEL[a.kycStatus]).toLowerCase(),
                      })}
                    >
                      <span
                        className="adm-blocked"
                        tabIndex={0}
                        aria-label={t('Approve is unavailable: identity verification is {status}', {
                          status: t(KYC_LABEL[a.kycStatus]).toLowerCase(),
                        })}
                      >
                        {approve}
                      </span>
                    </Tooltip>
                  ) : (
                    approve
                  )}
                </div>
              );
            },
          } satisfies Column<AdminPayoutAccountDto>,
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title={t('Payout wallets')}
        subtitle={t('USDT wallets merchants want to be paid out to. Only the masked address is shown.')}
      />
      <div className="stack">
        <Tabs
          label={t('Payout wallet status')}
          value={status}
          onChange={(id) => setStatus(id as PayoutAccountStatus)}
          items={TABS.map((tab) => ({ id: tab.id, label: t(tab.label) }))}
        />
        <div className="adm-filters">
          <SearchField label={t('Search payout wallets')} placeholder={t('Search by wallet name, merchant or id')} onChange={setQ} />
          <Select
            label={t('Network')}
            hideLabel
            value={network}
            onChange={(e) => setNetwork(isPayoutNetwork(e.target.value) ? e.target.value : e.target.value === 'pix' ? 'pix' : '')}
            options={[
              { value: '', label: t('All networks') },
              ...PAYOUT_NETWORKS.map((n) => ({ value: n, label: PAYOUT_NETWORK_META[n].label })),
              { value: 'pix', label: t('Pix keys') },
            ]}
          />
        </div>
        <PagedTable
          query={query}
          caption={t('Payout wallets: {status}', { status: t(TABS.find((tab) => tab.id === status)!.label).toLowerCase() })}
          noun={t('payout wallets')}
          columns={columns}
          rowKey={(a) => a.id}
          empty={
            q || network ? (
              <NothingFound what={t('payout wallets')} filtered />
            ) : (
              <EmptyState
                icon={null}
                title={status === 'in_review' ? t('Nothing is waiting') : t('Nothing here')}
                description={
                  status === 'in_review' ? t('No payout wallet is waiting for a decision.') : t('No payout wallet has this status.')
                }
              />
            )
          }
        />
      </div>

      <StaffActionDialog
        open={pending?.kind === 'approve'}
        onClose={() => setPending(null)}
        title={t('Approve this payout wallet?')}
        description={
          pending
            ? t('{name} · {label}. Live withdrawals can go to this wallet (after the waiting period for new wallets).', {
                name: pending.account.name,
                label: pending.account.label,
              })
            : ''
        }
        confirmLabel={t('Approve wallet')}
        successTitle={t('Payout wallet approved')}
        run={async () => {
          await approvePayoutAccount(pending!.account.id);
          await done();
        }}
      />
      <StaffActionDialog
        open={pending?.kind === 'reject'}
        onClose={() => setPending(null)}
        title={t('Reject this payout wallet?')}
        description={
          pending
            ? t('{name} · {label}. The merchant can add another wallet.', { name: pending.account.name, label: pending.account.label })
            : ''
        }
        confirmLabel={t('Reject wallet')}
        danger
        reason={{
          label: t('Reason'),
          hint: t('The merchant reads this. Keep it factual and free of internal notes (300 characters at most).'),
        }}
        successTitle={t('Payout wallet rejected')}
        run={async (reason) => {
          await rejectPayoutAccount(pending!.account.id, reason);
          await done();
        }}
      />
    </>
  );
}
