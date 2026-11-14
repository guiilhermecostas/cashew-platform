import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  PAYOUT_NETWORKS,
  PAYOUT_NETWORK_META,
  isPayoutNetwork,
  normalizeTxHash,
  type AdminWithdrawalDto,
  type PayoutNetwork,
  type PayoutStatus,
} from '@cashew/shared';
import { Button, CopyButton, Dialog, EmptyState, Input, PageHeader, Select, Tabs, type Column } from '../../components/ui';
import { formatDateTime, money } from '../../lib/format';
import { ADMIN_KEY, failWithdrawal, payWithdrawal, revealWithdrawalAddress, startWithdrawal, useWithdrawals } from './api';
import { NothingFound, PagedTable, Person, SearchField, StaffActionDialog, WithdrawalBadge } from './components';
import { useAdminTitle } from './hooks';
import { networkLabel } from './labels';
import { useStaff } from './session';

const TABS: Array<{ id: PayoutStatus; label: string }> = [
  { id: 'pending', label: 'Pending' },
  { id: 'in_transit', label: 'In transit' },
  { id: 'paid', label: 'Paid' },
  { id: 'failed', label: 'Failed' },
  { id: 'canceled', label: 'Canceled' },
];

const usdt = (cents: number) =>
  `${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)} USDT`;
const usd = (cents: number) => money(cents, 'USD');

type Pending = { kind: 'start' | 'paid' | 'failed' | 'address'; w: AdminWithdrawalDto } | null;

/**
 * The withdrawal desk (ADR-0017): live withdrawals waiting for the team. Staff see the MASKED destination in the list; the address to send the USDT to
 * is revealed for ONE withdrawal at a time (a decision with a fresh authenticator code, audited on the server) and is never kept after the dialog closes.
 */
export function WithdrawalsPage() {
  useAdminTitle('Withdrawals');
  const { can } = useStaff();
  const qc = useQueryClient();
  const [status, setStatus] = useState<PayoutStatus>('pending');
  const [network, setNetwork] = useState<PayoutNetwork | ''>('');
  const [q, setQ] = useState('');
  const [pending, setPending] = useState<Pending>(null);
  const [txHash, setTxHash] = useState('');
  const [txError, setTxError] = useState<string>();
  // The address lives only here, only while its own dialog is open, and is never put in the query cache.
  const [revealed, setRevealed] = useState<{ w: AdminWithdrawalDto; address: string } | null>(null);
  const query = useWithdrawals({ status, limit: 25, ...(network ? { network } : {}), ...(q ? { q } : {}) });
  const mayProcess = can('payouts:process');
  const done = () => qc.invalidateQueries({ queryKey: [ADMIN_KEY] });
  const close = () => {
    setPending(null);
    setTxHash('');
    setTxError(undefined);
  };

  const columns: Array<Column<AdminWithdrawalDto>> = [
    {
      key: 'requested',
      header: 'Requested',
      cell: (w) => (
        <div className="adm-cell">
          <span className="nowrap">{formatDateTime(w.createdAt)}</span>
          <span className="muted small mono trunc">{w.id}</span>
        </div>
      ),
    },
    {
      key: 'merchant',
      header: 'Merchant',
      cell: (w) => (
        <Link
          to={`/admin/merchants/${encodeURIComponent(w.accountId)}`}
          className="adm-link"
          aria-label={`Open merchant ${w.merchant.name}`}
        >
          <Person name={w.merchant.name} email={w.merchant.email} />
        </Link>
      ),
    },
    {
      key: 'send',
      header: 'Send',
      align: 'right',
      className: 'num',
      cell: (w) => (
        <div className="adm-cell">
          <b className="nowrap">{usdt(w.usdtAmount)}</b>
          <span className="muted small nowrap">
            {money(w.amount, w.currency)}
            {w.exchangeRate ? ` at ${w.exchangeRate}` : ''} − fee {usd(w.fee)}
          </span>
        </div>
      ),
    },
    {
      key: 'dest',
      header: 'Destination',
      cell: (w) => (
        <div className="adm-cell">
          <span className="mono trunc">{w.destination}</span>
          <span className="muted small">{networkLabel(w.network)}</span>
          {w.txHash && (
            <span className="muted small row" style={{ gap: 4 }}>
              <span className="mono trunc" title={w.txHash}>
                {w.txHash}
              </span>
              <CopyButton value={w.txHash} label="Copy transaction hash" size="sm" />
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (w) => (
        <div className="adm-cell">
          <WithdrawalBadge status={w.status} />
          {w.failureReason && <span className="muted small">{w.failureReason}</span>}
          {w.processedBy && w.processedAt && (
            <span className="muted small">
              {w.processedBy} · {formatDateTime(w.processedAt)}
            </span>
          )}
        </div>
      ),
    },
    ...(mayProcess
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">Actions</span>,
            align: 'right',
            cell: (w) => {
              const open = w.status === 'pending' || w.status === 'in_transit';
              if (!open) return null;
              return (
                <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                  <Button size="sm" onClick={() => setPending({ kind: 'address', w })} aria-label={`Show the address of ${w.id}`}>
                    Address
                  </Button>
                  {w.status === 'pending' && (
                    <Button size="sm" onClick={() => setPending({ kind: 'start', w })} aria-label={`Start ${w.id}`}>
                      Start
                    </Button>
                  )}
                  <Button size="sm" variant="primary" onClick={() => setPending({ kind: 'paid', w })} aria-label={`Mark ${w.id} as paid`}>
                    Mark paid
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setPending({ kind: 'failed', w })} aria-label={`Mark ${w.id} as failed`}>
                    Fail
                  </Button>
                </div>
              );
            },
          } satisfies Column<AdminWithdrawalDto>,
        ]
      : []),
  ];

  const w = pending?.w;
  const sendLine = w ? `${usdt(w.usdtAmount)} on ${networkLabel(w.network)} to ${w.destination}` : '';

  return (
    <>
      <PageHeader
        title="Withdrawals"
        subtitle="Live USDT withdrawals waiting for the team. The address is only shown while you send the funds."
      />
      <div className="stack">
        <Tabs
          label="Withdrawal status"
          value={status}
          onChange={(id) => setStatus(id as PayoutStatus)}
          items={TABS.map((t) => ({ id: t.id, label: t.label }))}
        />
        <div className="adm-filters">
          <SearchField label="Search withdrawals" placeholder="Search by id, merchant or transaction hash" onChange={setQ} />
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
          caption={`Withdrawals: ${TABS.find((t) => t.id === status)?.label.toLowerCase()}`}
          noun="withdrawals"
          columns={columns}
          rowKey={(x) => x.id}
          empty={
            q || network ? (
              <NothingFound what="withdrawals" filtered />
            ) : (
              <EmptyState
                icon={null}
                title={status === 'pending' ? 'Nothing is waiting' : 'Nothing here'}
                description={status === 'pending' ? 'No withdrawal is waiting to be sent.' : 'No withdrawal has this status.'}
              />
            )
          }
        />
      </div>

      <StaffActionDialog
        open={pending?.kind === 'start'}
        onClose={close}
        title="Start this withdrawal?"
        description={`${sendLine}. The merchant can no longer cancel it once it is started.`}
        confirmLabel="Start withdrawal"
        successTitle="Withdrawal started"
        run={async () => {
          await startWithdrawal(w!.id);
          await done();
        }}
      />
      <StaffActionDialog
        open={pending?.kind === 'address'}
        onClose={close}
        title="Show the wallet address"
        description={`${sendLine}. Showing the address is recorded in the audit log.`}
        confirmLabel="Show address"
        successTitle="Address shown"
        run={async () => {
          const r = await revealWithdrawalAddress(w!.id);
          setRevealed({ w: w!, address: r.address });
        }}
      />
      <Dialog
        open={!!revealed}
        onClose={() => setRevealed(null)}
        title="Send the USDT to this address"
        description={
          revealed
            ? `${usdt(revealed.w.usdtAmount)} on ${networkLabel(revealed.w.network)}. Close this window when you are done: the address is not kept.`
            : undefined
        }
        footer={
          <Button variant="primary" onClick={() => setRevealed(null)} data-autofocus="">
            Done
          </Button>
        }
      >
        {revealed && (
          <div className="stack stack-2" role="status">
            <span className="muted small">
              Network: {networkLabel(revealed.w.network)}. A transfer on another network cannot be recovered.
            </span>
            <div className="row" style={{ gap: 6 }}>
              <code className="mono" style={{ overflowWrap: 'anywhere' }}>
                {revealed.address}
              </code>
              <CopyButton value={revealed.address} label="Copy wallet address" size="sm" />
            </div>
          </div>
        )}
      </Dialog>
      <StaffActionDialog
        open={pending?.kind === 'paid'}
        onClose={close}
        title="Mark this withdrawal as paid"
        description={`${sendLine}. Enter the blockchain transaction hash of the transfer.`}
        confirmLabel="Mark as paid"
        successTitle="Withdrawal marked as paid"
        validate={() => {
          const ok = !!w?.network && normalizeTxHash(w.network, txHash) !== null;
          setTxError(ok ? undefined : `Not a valid ${w?.network ? PAYOUT_NETWORK_META[w.network].name : ''} transaction hash`);
          return ok;
        }}
        run={async () => {
          await payWithdrawal(w!.id, txHash.trim());
          await done();
        }}
      >
        <Input
          label="Transaction hash"
          name="txHash"
          autoComplete="off"
          spellCheck={false}
          className="mono"
          value={txHash}
          onChange={(e) => {
            setTxHash(e.target.value);
            setTxError(undefined);
          }}
          error={txError}
          hint="Copy it from the wallet or the block explorer. It is shown to the merchant."
          required
        />
      </StaffActionDialog>
      <StaffActionDialog
        open={pending?.kind === 'failed'}
        onClose={close}
        title="Mark this withdrawal as failed?"
        description={`${sendLine}. The whole amount, fee included, goes back to the merchant's balance.`}
        confirmLabel="Mark as failed"
        danger
        reason={{
          label: 'Reason',
          hint: 'The merchant reads this. Keep it factual and free of internal notes (300 characters at most).',
          missing: 'Tell the merchant why it could not be sent',
        }}
        successTitle="Withdrawal marked as failed"
        run={async (reason) => {
          await failWithdrawal(w!.id, reason);
          await done();
        }}
      />
    </>
  );
}
