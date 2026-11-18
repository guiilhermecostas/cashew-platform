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
import { formatDateTime, money, numberFormatter } from '../../lib/format';
import { msg, t } from '../../i18n';
import { ADMIN_KEY, failWithdrawal, payWithdrawal, revealWithdrawalAddress, startWithdrawal, useWithdrawals } from './api';
import { NothingFound, PagedTable, Person, SearchField, StaffActionDialog, WithdrawalBadge } from './components';
import { useAdminTitle } from './hooks';
import { networkLabel } from './labels';
import { useStaff } from './session';

const TABS: Array<{ id: PayoutStatus; label: string }> = [
  { id: 'pending', label: msg('Pending') },
  { id: 'in_transit', label: msg('In transit') },
  { id: 'paid', label: msg('Paid') },
  { id: 'failed', label: msg('Failed') },
  { id: 'canceled', label: msg('Canceled') },
];

const usdt = (cents: number) => `${numberFormatter({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)} USDT`;
const usd = (cents: number) => money(cents, 'USD');

type Pending = { kind: 'start' | 'paid' | 'failed' | 'address'; w: AdminWithdrawalDto } | null;

/**
 * The withdrawal desk (ADR-0017): live withdrawals waiting for the team. Staff see the MASKED destination in the list; the address to send the USDT to
 * is revealed for ONE withdrawal at a time (a decision with a fresh authenticator code, audited on the server) and is never kept after the dialog closes.
 */
export function WithdrawalsPage() {
  useAdminTitle(t('Withdrawals'));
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
      header: t('Requested'),
      cell: (w) => (
        <div className="adm-cell">
          <span className="nowrap">{formatDateTime(w.createdAt)}</span>
          <span className="muted small mono trunc">{w.id}</span>
        </div>
      ),
    },
    {
      key: 'merchant',
      header: t('Merchant'),
      cell: (w) => (
        <Link
          to={`/admin/merchants/${encodeURIComponent(w.accountId)}`}
          className="adm-link"
          aria-label={t('Open merchant {name}', { name: w.merchant.name })}
        >
          <Person name={w.merchant.name} email={w.merchant.email} />
        </Link>
      ),
    },
    {
      key: 'send',
      header: t('Send'),
      align: 'right',
      className: 'num',
      cell: (w) => (
        <div className="adm-cell">
          <b className="nowrap">{usdt(w.usdtAmount)}</b>
          <span className="muted small nowrap">
            {w.exchangeRate
              ? t('{amount} at {rate} − fee {fee}', { amount: money(w.amount, w.currency), rate: w.exchangeRate, fee: usd(w.fee) })
              : t('{amount} − fee {fee}', { amount: money(w.amount, w.currency), fee: usd(w.fee) })}
          </span>
        </div>
      ),
    },
    {
      key: 'dest',
      header: t('Destination'),
      cell: (w) => (
        <div className="adm-cell">
          <span className="mono trunc">{w.destination}</span>
          <span className="muted small">{networkLabel(w.network)}</span>
          {w.txHash && (
            <span className="muted small row" style={{ gap: 4 }}>
              <span className="mono trunc" title={w.txHash}>
                {w.txHash}
              </span>
              <CopyButton value={w.txHash} label={t('Copy transaction hash')} size="sm" />
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: t('Status'),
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
            header: <span className="sr-only">{t('Actions')}</span>,
            align: 'right',
            cell: (w) => {
              const open = w.status === 'pending' || w.status === 'in_transit';
              if (!open) return null;
              return (
                <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                  <Button
                    size="sm"
                    onClick={() => setPending({ kind: 'address', w })}
                    aria-label={t('Show the address of {id}', { id: w.id })}
                  >
                    {t('Address')}
                  </Button>
                  {w.status === 'pending' && (
                    <Button size="sm" onClick={() => setPending({ kind: 'start', w })} aria-label={t('Start {id}', { id: w.id })}>
                      {t('Start')}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setPending({ kind: 'paid', w })}
                    aria-label={t('Mark {id} as paid', { id: w.id })}
                  >
                    {t('Mark paid')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setPending({ kind: 'failed', w })}
                    aria-label={t('Mark {id} as failed', { id: w.id })}
                  >
                    {t('Fail')}
                  </Button>
                </div>
              );
            },
          } satisfies Column<AdminWithdrawalDto>,
        ]
      : []),
  ];

  const w = pending?.w;
  const send = w ? { amount: usdt(w.usdtAmount), network: networkLabel(w.network), destination: w.destination } : null;

  return (
    <>
      <PageHeader
        title={t('Withdrawals')}
        subtitle={t('Live USDT withdrawals waiting for the team. The address is only shown while you send the funds.')}
      />
      <div className="stack">
        <Tabs
          label={t('Withdrawal status')}
          value={status}
          onChange={(id) => setStatus(id as PayoutStatus)}
          items={TABS.map((tab) => ({ id: tab.id, label: t(tab.label) }))}
        />
        <div className="adm-filters">
          <SearchField label={t('Search withdrawals')} placeholder={t('Search by id, merchant or transaction hash')} onChange={setQ} />
          <Select
            label={t('Network')}
            hideLabel
            value={network}
            onChange={(e) => setNetwork(isPayoutNetwork(e.target.value) ? e.target.value : '')}
            options={[
              { value: '', label: t('All networks') },
              ...PAYOUT_NETWORKS.map((n) => ({ value: n, label: PAYOUT_NETWORK_META[n].label })),
            ]}
          />
        </div>
        <PagedTable
          query={query}
          caption={t('Withdrawals: {status}', { status: t(TABS.find((tab) => tab.id === status)!.label).toLowerCase() })}
          noun={t('withdrawals')}
          columns={columns}
          rowKey={(x) => x.id}
          empty={
            q || network ? (
              <NothingFound what={t('withdrawals')} filtered />
            ) : (
              <EmptyState
                icon={null}
                title={status === 'pending' ? t('Nothing is waiting') : t('Nothing here')}
                description={status === 'pending' ? t('No withdrawal is waiting to be sent.') : t('No withdrawal has this status.')}
              />
            )
          }
        />
      </div>

      <StaffActionDialog
        open={pending?.kind === 'start'}
        onClose={close}
        title={t('Start this withdrawal?')}
        description={
          send ? t('{amount} on {network} to {destination}. The merchant can no longer cancel it once it is started.', send) : ''
        }
        confirmLabel={t('Start withdrawal')}
        successTitle={t('Withdrawal started')}
        run={async () => {
          await startWithdrawal(w!.id);
          await done();
        }}
      />
      <StaffActionDialog
        open={pending?.kind === 'address'}
        onClose={close}
        title={t('Show the wallet address')}
        description={send ? t('{amount} on {network} to {destination}. Showing the address is recorded in the audit log.', send) : ''}
        confirmLabel={t('Show address')}
        successTitle={t('Address shown')}
        run={async () => {
          const r = await revealWithdrawalAddress(w!.id);
          setRevealed({ w: w!, address: r.address });
        }}
      />
      <Dialog
        open={!!revealed}
        onClose={() => setRevealed(null)}
        title={t('Send the USDT to this address')}
        description={
          revealed
            ? t('{amount} on {network}. Close this window when you are done: the address is not kept.', {
                amount: usdt(revealed.w.usdtAmount),
                network: networkLabel(revealed.w.network),
              })
            : undefined
        }
        footer={
          <Button variant="primary" onClick={() => setRevealed(null)} data-autofocus="">
            {t('Done')}
          </Button>
        }
      >
        {revealed && (
          <div className="stack stack-2" role="status">
            <span className="muted small">
              {t('Network: {network}. A transfer on another network cannot be recovered.', { network: networkLabel(revealed.w.network) })}
            </span>
            <div className="row" style={{ gap: 6 }}>
              <code className="mono" style={{ overflowWrap: 'anywhere' }}>
                {revealed.address}
              </code>
              <CopyButton value={revealed.address} label={t('Copy wallet address')} size="sm" />
            </div>
          </div>
        )}
      </Dialog>
      <StaffActionDialog
        open={pending?.kind === 'paid'}
        onClose={close}
        title={t('Mark this withdrawal as paid')}
        description={send ? t('{amount} on {network} to {destination}. Enter the blockchain transaction hash of the transfer.', send) : ''}
        confirmLabel={t('Mark as paid')}
        successTitle={t('Withdrawal marked as paid')}
        validate={() => {
          const ok = !!w?.network && normalizeTxHash(w.network, txHash) !== null;
          setTxError(
            ok
              ? undefined
              : t('Not a valid {network} transaction hash', { network: w?.network ? PAYOUT_NETWORK_META[w.network].name : '' }),
          );
          return ok;
        }}
        run={async () => {
          await payWithdrawal(w!.id, txHash.trim());
          await done();
        }}
      >
        <Input
          label={t('Transaction hash')}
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
          hint={t('Copy it from the wallet or the block explorer. It is shown to the merchant.')}
          required
        />
      </StaffActionDialog>
      <StaffActionDialog
        open={pending?.kind === 'failed'}
        onClose={close}
        title={t('Mark this withdrawal as failed?')}
        description={
          send
            ? t("{amount} on {network} to {destination}. The whole amount, fee included, goes back to the merchant's balance.", send)
            : ''
        }
        confirmLabel={t('Mark as failed')}
        danger
        reason={{
          label: t('Reason'),
          hint: t('The merchant reads this. Keep it factual and free of internal notes (300 characters at most).'),
          missing: t('Tell the merchant why it could not be sent'),
        }}
        successTitle={t('Withdrawal marked as failed')}
        run={async (reason) => {
          await failWithdrawal(w!.id, reason);
          await done();
        }}
      />
    </>
  );
}
