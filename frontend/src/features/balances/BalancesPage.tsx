import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { BalanceDto, Currency, PayoutDto } from '@cashew/shared';
import { Banner, Button, Card, CardBody, CardHeader, DataTable, EmptyState, PageHeader, Skeleton, type Column } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { formatDate, formatDateTime, money } from '../../lib/format';
import { useDocumentTitle } from '../../lib/hooks';
import { useMode } from '../../lib/mode';
import { isFinalPayout, useBalances, usePayouts } from './api';
import { CreatePayoutDialog } from './CreatePayoutDialog';
import { PayoutStatusBadge } from './PayoutStatus';
import { PAYOUT_MIN } from './payoutValidation';
import '../payments/payments.css';
import './balances.css';

const CURRENCY_NAME: Record<Currency, string> = { USD: 'US dollars', EUR: 'Euros' };

function BalanceCard({ balance, onPayout }: { balance: BalanceDto; onPayout: () => void }) {
  const { currency, available, pending } = balance;
  const canPayout = available >= PAYOUT_MIN;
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
        <div className="row wrap balance-actions">
          <Button variant="primary" onClick={onPayout} disabled={!canPayout}>
            Create payout
          </Button>
          {!canPayout && (
            <span className="muted small">
              {available < 0 ? 'Your balance is negative until pending funds settle.' : 'Nothing available to pay out yet.'}
            </span>
          )}
        </div>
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

const columns: Array<Column<PayoutDto>> = [
  {
    key: 'amount',
    header: 'Amount',
    align: 'right',
    className: 'num',
    cell: (p) => <b className="nowrap">{money(p.amount, p.currency)}</b>,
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
  { key: 'dest', header: 'Destination', cell: (p) => <span className="trunc">{p.destination}</span> },
  { key: 'arrival', header: 'Arrival', cell: (p) => <span className="nowrap">{formatDate(p.arrivalDate)}</span> },
  { key: 'created', header: 'Created', cell: (p) => <span className="nowrap muted">{formatDateTime(p.createdAt)}</span> },
];

export function BalancesPage() {
  useDocumentTitle('Balances');
  const { mode } = useMode();
  const balances = useBalances(mode);
  const payouts = usePayouts(mode);
  const [payoutFor, setPayoutFor] = useState<Currency | null>(null);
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
              balances.data.balances.map((b) => <BalanceCard key={b.currency} balance={b} onPayout={() => setPayoutFor(b.currency)} />)
            )}
          </div>
        )}

        {mode === 'test' ? (
          <Banner tone="info" title="How settlement works (sandbox: about 2 minutes)">
            The money from a successful payment first shows as <b>Pending</b> in your balance (not yet settled). In the sandbox it moves to{' '}
            <b>Available</b> after about 2 minutes, and then you can pay it out. In live mode settlement takes {settlement} days (T+
            {settlement}). Refunds reduce your available balance immediately. Test payouts go to a simulated test bank, so no real money
            moves.
          </Banner>
        ) : (
          <Banner tone="info" title={`How settlement works (T+${settlement})`}>
            The money from a successful payment first shows as <b>Pending</b> in your balance (not yet settled). After {settlement} days it
            moves to <b>Available</b>, and then you can pay it out to your bank account. Refunds reduce your available balance immediately.
            Live payouts need two-factor authentication and an approved payout account in that currency: manage them in{' '}
            <Link to="/settings?tab=payouts">Settings &gt; Payouts</Link>.
          </Banner>
        )}

        <section aria-labelledby="payouts-title" className="stack">
          <div className="row between wrap">
            <h2 id="payouts-title" className="section-head">
              Payouts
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
              title="We could not load your payouts"
            />
          ) : (
            <>
              <DataTable
                caption="Payouts"
                columns={columns}
                rows={payouts.isPending ? undefined : rows}
                loading={payouts.isPending}
                rowKey={(p) => p.id}
                empty={
                  <EmptyState
                    icon="balances"
                    title="No payouts yet"
                    description={
                      mode === 'live'
                        ? 'Payouts to your bank account will be listed here.'
                        : 'Create a test payout from your available balance to see how payouts progress.'
                    }
                  />
                }
              />
              {payouts.isError && (
                <ErrorState error={payouts.error} onRetry={() => void payouts.fetchNextPage()} title="We could not load more payouts" />
              )}
              {payouts.hasNextPage && (
                <div className="row end">
                  <Button
                    onClick={() => void payouts.fetchNextPage()}
                    loading={payouts.isFetchingNextPage}
                    loadingLabel="Loading more payouts"
                  >
                    Load more
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <CreatePayoutDialog
        open={!!target}
        onClose={() => setPayoutFor(null)}
        currency={payoutFor ?? 'USD'}
        available={target?.available ?? 0}
        mode={mode}
      />
    </>
  );
}
