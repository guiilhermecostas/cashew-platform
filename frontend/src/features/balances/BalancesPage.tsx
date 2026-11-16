import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { BalanceDto, Currency, PayoutDto, WithdrawalTerms } from '@cashew/shared';
import {
  Banner,
  Button,
  Card,
  CardBody,
  CardHeader,
  CopyButton,
  DataTable,
  EmptyState,
  PageHeader,
  Skeleton,
  type Column,
} from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatDateTime, money } from '../../lib/format';
import { useAccess } from '../../lib/access';
import { useDocumentTitle } from '../../lib/hooks';
import { useMode } from '../../lib/mode';
import { isFinalPayout, useBalances, usePayouts, useWithdrawalTerms } from './api';
import { CancelWithdrawalDialog } from './CancelWithdrawalDialog';
import { CreatePayoutDialog } from './CreatePayoutDialog';
import { PayoutStatusBadge } from './PayoutStatus';
import { networkText, shortHash, usdt } from './payoutFormat';
import '../payments/payments.css';
import './balances.css';

const CURRENCY_NAME: Record<Currency, string> = { USD: 'US dollars', EUR: 'Euros' };

function BalanceCard({
  balance,
  onPayout,
  minimum,
}: {
  balance: BalanceDto;
  /** Undefined when the person's role cannot request withdrawals: the card then only shows the figures. */
  onPayout: (() => void) | undefined;
  minimum: number;
}) {
  const { currency, available, pending } = balance;
  const canPayout = available >= minimum;
  return (
    <Card as="article" aria-label={`${currency} balance`} className="balance-card">
      <CardHeader title={currency} subtitle={CURRENCY_NAME[currency]} level={2} />
      <CardBody>
        <dl className="balance-figures">
          <div>
            <dt>Available</dt>
            <dd className="balance-main">{money(available, currency)}</dd>
          </div>
          <div>
            <dt>Pending</dt>
            <dd className="balance-sub">{money(pending, currency)}</dd>
          </div>
        </dl>
        {onPayout && (
          <div className="row wrap balance-actions">
            <Button variant="primary" onClick={onPayout} disabled={!canPayout}>
              Withdraw
            </Button>
            {!canPayout && (
              <span className="muted small">
                {available < 0
                  ? 'Your balance is negative until pending funds settle.'
                  : `Withdrawals start at ${money(minimum, currency)}.`}
              </span>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function BalanceSkeleton() {
  return (
    <Card padded aria-busy="true">
      <Skeleton width={60} height={18} />
      <div style={{ height: 14 }} />
      <Skeleton width={160} height={32} />
      <div style={{ height: 10 }} />
      <Skeleton width={110} height={16} />
    </Card>
  );
}

const makeColumns = (onCancel: ((p: PayoutDto) => void) | undefined): Array<Column<PayoutDto>> => [
  {
    key: 'amount',
    header: 'Amount',
    align: 'right',
    className: 'num',
    cell: (p) => (
      <div className="cell-stack">
        <b className="nowrap">{money(p.amount, p.currency)}</b>
        {p.exchangeRate && <span className="muted small nowrap">at {p.exchangeRate}</span>}
      </div>
    ),
  },
  {
    key: 'receive',
    header: 'You receive',
    align: 'right',
    className: 'num',
    cell: (p) => (
      <div className="cell-stack">
        <b className="nowrap">{usdt(p.usdtAmount)}</b>
        <span className="muted small nowrap">fee {money(p.fee, 'USD')}</span>
      </div>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (p) => (
      <div className="cell-stack">
        <PayoutStatusBadge status={p.status} />
        {p.failureReason && <span className="muted small">{p.failureReason}</span>}
      </div>
    ),
  },
  {
    key: 'dest',
    header: 'Destination',
    cell: (p) => (
      <div className="cell-stack">
        <span className="trunc">{p.destination}</span>
        {p.network && <span className="muted small">{networkText(p.network)}</span>}
        {p.txHash && (
          <span className="hash-cell muted small">
            <span className="mono" title={p.txHash}>
              {shortHash(p.txHash)}
            </span>
            <CopyButton value={p.txHash} label="Copy transaction hash" size="sm" />
          </span>
        )}
      </div>
    ),
  },
  { key: 'created', header: 'Requested', cell: (p) => <span className="nowrap muted">{formatDateTime(p.createdAt)}</span> },
  {
    key: 'actions',
    header: <span className="sr-only">Actions</span>,
    align: 'right',
    cell: (p) =>
      onCancel && p.status === 'pending' ? (
        <Button size="sm" variant="ghost" onClick={() => onCancel(p)} aria-label={`Cancel withdrawal of ${money(p.amount, p.currency)}`}>
          Cancel
        </Button>
      ) : null,
  },
];

const DEFAULT_MIN = 10_000; // shown until the terms are loaded; the server decides
const minimumOf = (terms: WithdrawalTerms | undefined, currency: Currency) =>
  terms ? (currency === 'USD' ? terms.minUsd : terms.minEur) : DEFAULT_MIN;

export function BalancesPage() {
  useDocumentTitle('Balances');
  const { mode } = useMode();
  const balances = useBalances(mode);
  const payouts = usePayouts(mode);
  const { can } = useAccess();
  const canSeeWallets = can('wallets:read');
  const mayWithdraw = can('payouts:request'); // other roles see the balances and the history, and are not offered to move money
  const termsQ = useWithdrawalTerms(mayWithdraw);
  const [payoutFor, setPayoutFor] = useState<Currency | null>(null);
  const [toCancel, setToCancel] = useState<PayoutDto | null>(null);
  const columns = makeColumns(mayWithdraw ? setToCancel : undefined);
  const rows = payouts.data?.pages.flatMap((p) => p.data) ?? [];
  const inFlight = rows.some((p) => !isFinalPayout(p));
  const settlement = balances.data?.settlementDays ?? 2;
  const target = balances.data?.balances.find((b) => b.currency === payoutFor);

  return (
    <>
      <PageHeader
        title="Balances"
        subtitle={mode === 'test' ? 'Sandbox balances. No real money moves.' : 'Your live balances and payouts.'}
      />

      <div className="stack-5 stack">
        {balances.isError ? (
          <ErrorState
            error={balances.error}
            onRetry={() => void balances.refetch()}
            retrying={balances.isFetching}
            title="We could not load your balances"
          />
        ) : (
          <div className="grid cols-2">
            {balances.isPending ? (
              <>
                <BalanceSkeleton />
                <BalanceSkeleton />
              </>
            ) : (
              balances.data.balances.map((b) => (
                <BalanceCard
                  key={b.currency}
                  balance={b}
                  minimum={minimumOf(termsQ.data, b.currency)}
                  onPayout={mayWithdraw ? () => setPayoutFor(b.currency) : undefined}
                />
              ))
            )}
          </div>
        )}

        {mode === 'test' ? (
          <Banner tone="info" title="How settlement works (sandbox: about 2 minutes)">
            The money from a successful payment first shows as <b>Pending</b> in your balance (not yet settled). In the sandbox it moves to{' '}
            <b>Available</b> after about 2 minutes, and then you can pay it out. In live mode settlement takes {settlement} days (T+
            {settlement}). Refunds reduce your available balance immediately. Test withdrawals are simulated, so no real money moves.
          </Banner>
        ) : (
          <Banner tone="info" title={`How settlement works (T+${settlement})`}>
            The money from a successful payment first shows as <b>Pending</b> in your balance (not yet settled). After {settlement} days it
            moves to <b>Available</b>, and then you can withdraw it in USDT. A flat fee is deducted from each withdrawal. Refunds reduce
            your available balance immediately. Live withdrawals need two-factor authentication and an approved wallet
            {canSeeWallets ? (
              <>
                : manage them in <Link to="/settings?tab=payouts">Settings &gt; Payouts</Link>
              </>
            ) : null}
            .
          </Banner>
        )}

        <section aria-labelledby="payouts-title" className="stack">
          <div className="row between wrap">
            <h2 id="payouts-title" className="section-head">
              Withdrawals
            </h2>
            {inFlight && (
              <span className="muted small row" role="status">
                <span className="live-dot" aria-hidden="true" />
                Updating automatically
              </span>
            )}
          </div>
          {payouts.isError && rows.length === 0 ? (
            <ErrorState
              error={payouts.error}
              onRetry={() => void payouts.refetch()}
              retrying={payouts.isFetching}
              title="We could not load your withdrawals"
            />
          ) : (
            <>
              <DataTable
                caption="Withdrawals"
                columns={columns}
                rows={payouts.isPending ? undefined : rows}
                loading={payouts.isPending}
                rowKey={(p) => p.id}
                empty={
                  <EmptyState
                    icon={null}
                    title="No withdrawals yet"
                    description={
                      mode === 'live'
                        ? 'Your USDT withdrawals will be listed here.'
                        : 'Make a test withdrawal from your available balance to see how withdrawals progress.'
                    }
                  />
                }
              />
              {payouts.isError && (
                <ErrorState error={payouts.error} onRetry={() => void payouts.fetchNextPage()} title="We could not load more withdrawals" />
              )}
              {payouts.hasNextPage && (
                <div className="row end">
                  <Button
                    onClick={() => void payouts.fetchNextPage()}
                    loading={payouts.isFetchingNextPage}
                    loadingLabel="Loading more withdrawals"
                  >
                    Load more
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {mayWithdraw && (
        <>
          <CancelWithdrawalDialog payout={toCancel} onClose={() => setToCancel(null)} />
          <CreatePayoutDialog
            open={!!target}
            onClose={() => setPayoutFor(null)}
            currency={payoutFor ?? 'USD'}
            available={target?.available ?? 0}
            mode={mode}
          />
        </>
      )}
    </>
  );
}
