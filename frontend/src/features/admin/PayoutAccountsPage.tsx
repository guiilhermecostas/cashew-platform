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
import { ADMIN_KEY, approvePayoutAccount, rejectPayoutAccount, usePayoutAccounts } from './api';
import { KycBadge, NothingFound, PagedTable, PayoutBadge, Person, SearchField, StaffActionDialog } from './components';
import { KYC_LABEL } from './labels';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';

const TABS: Array<{ id: PayoutAccountStatus; label: string }> = [
  { id: 'in_review', label: 'In review' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
];

type Pending = { kind: 'approve' | 'reject'; account: AdminPayoutAccountDto } | null;

export function PayoutAccountsPage() {
  useAdminTitle('Payout wallets');
  const { can } = useStaff();
  const qc = useQueryClient();
  const [status, setStatus] = useState<PayoutAccountStatus>('in_review');
  const [network, setNetwork] = useState<PayoutNetwork | ''>('');
  const [q, setQ] = useState('');
  const [pending, setPending] = useState<Pending>(null);
  const query = usePayoutAccounts({ status, limit: 25, ...(network ? { network } : {}), ...(q ? { q } : {}) });
  const mayReview = can('payout_accounts:review');
  const done = () => qc.invalidateQueries({ queryKey: [ADMIN_KEY] });

  const columns: Array<Column<AdminPayoutAccountDto>> = [
    { key: 'network', header: 'Network', cell: (a) => PAYOUT_NETWORK_META[a.network].label },
    {
      key: 'account',
      header: 'Wallet',
      cell: (a) => (
        <div className="adm-cell">
          <span className="trunc">{a.name}</span>
          <span className="muted small mono trunc">{a.label}</span>
        </div>
      ),
    },
    {
      key: 'merchant',
      header: 'Merchant',
      cell: (a) => (
        <Link to={`/admin/merchants/${encodeURIComponent(a.accountId)}`} className="adm-link" aria-label={`Open merchant ${a.owner.name}`}>
          <Person name={a.owner.name} email={a.owner.email} />
        </Link>
      ),
    },
    { key: 'kyc', header: 'Merchant verification', cell: (a) => <KycBadge status={a.kycStatus} /> },
    { key: 'status', header: 'Status', cell: (a) => <PayoutBadge status={a.status} /> },
    { key: 'added', header: 'Added', cell: (a) => <span className="nowrap">{formatDate(a.createdAt)}</span> },
    ...(status === 'in_review'
      ? []
      : [
          {
            key: 'review',
            header: 'Decision',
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
            header: <span className="sr-only">Decision</span>,
            align: 'right',
            cell: (a: AdminPayoutAccountDto) => {
              const blocked = a.kycStatus !== 'approved';
              const approve = (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={blocked}
                  onClick={() => setPending({ kind: 'approve', account: a })}
                  aria-label={`Approve account ${a.label}`}
                >
                  Approve
                </Button>
              );
              return (
                <div className="row end">
                  <Button size="sm" onClick={() => setPending({ kind: 'reject', account: a })} aria-label={`Reject account ${a.label}`}>
                    Reject
                  </Button>
                  {blocked ? (
                    <Tooltip content={`The merchant's identity verification is ${KYC_LABEL[a.kycStatus].toLowerCase()}. Approve it first.`}>
                      <span
                        className="adm-blocked"
                        tabIndex={0}
                        aria-label={`Approve is unavailable: identity verification is ${KYC_LABEL[a.kycStatus].toLowerCase()}`}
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
      <PageHeader title="Payout wallets" subtitle="USDT wallets merchants want to be paid out to. Only the masked address is shown." />
      <div className="stack">
        <Tabs
          label="Payout wallet status"
          value={status}
          onChange={(id) => setStatus(id as PayoutAccountStatus)}
          items={TABS.map((t) => ({ id: t.id, label: t.label }))}
        />
        <div className="adm-filters">
          <SearchField label="Search payout wallets" placeholder="Search by wallet name, merchant or id" onChange={setQ} />
          <Select
            label="Network"
            hideLabel
            value={network}
            onChange={(e) => setNetwork(isPayoutNetwork(e.target.value) ? e.target.value : '')}
            options={[
              { value: '', label: 'All networks' },
              ...PAYOUT_NETWORKS.map((n) => ({ value: n, label: PAYOUT_NETWORK_META[n].label })),
            ]}
          />
        </div>
        <PagedTable
          query={query}
          caption={`Payout wallets: ${TABS.find((t) => t.id === status)?.label.toLowerCase()}`}
          noun="payout wallets"
          columns={columns}
          rowKey={(a) => a.id}
          empty={
            q || network ? (
              <NothingFound what="payout wallets" filtered />
            ) : (
              <EmptyState
                icon={null}
                title={status === 'in_review' ? 'Nothing is waiting' : 'Nothing here'}
                description={status === 'in_review' ? 'No payout wallet is waiting for a decision.' : 'No payout wallet has this status.'}
              />
            )
          }
        />
      </div>

      <StaffActionDialog
        open={pending?.kind === 'approve'}
        onClose={() => setPending(null)}
        title="Approve this payout wallet?"
        description={
          pending
            ? `${pending.account.name} · ${pending.account.label}. Live withdrawals can go to this wallet (after the waiting period for new wallets).`
            : ''
        }
        confirmLabel="Approve wallet"
        successTitle="Payout wallet approved"
        run={async () => {
          await approvePayoutAccount(pending!.account.id);
          await done();
        }}
      />
      <StaffActionDialog
        open={pending?.kind === 'reject'}
        onClose={() => setPending(null)}
        title="Reject this payout wallet?"
        description={pending ? `${pending.account.name} · ${pending.account.label}. The merchant can add another wallet.` : ''}
        confirmLabel="Reject wallet"
        danger
        reason={{ label: 'Reason', hint: 'The merchant reads this. Keep it factual and free of internal notes (300 characters at most).' }}
        successTitle="Payout wallet rejected"
        run={async (reason) => {
          await rejectPayoutAccount(pending!.account.id, reason);
          await done();
        }}
      />
    </>
  );
}
