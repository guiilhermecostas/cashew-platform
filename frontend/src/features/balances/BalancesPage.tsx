import { useState } from 'react';
import { Link } from 'react-router-dom';
import { withdrawalMinimum, type BalanceDto, type Currency, type PayoutDto, type WithdrawalTerms } from '@cashew/shared';
import {
  Badge,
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
import { rich, t, tc, tServer } from '../../i18n';
import { formatDateTime, money } from '../../lib/format';
import { useAccess } from '../../lib/access';
import { useDocumentTitle } from '../../lib/hooks';
import { useMode } from '../../lib/mode';
import { isFinalPayout, useBalances, usePayouts, useWithdrawalTerms } from './api';
import { currenciesInUse, currencyName, offeredCurrencies } from '../../lib/currencies';
import { useRetained } from './reserves';
import { CancelWithdrawalDialog } from './CancelWithdrawalDialog';
import { CreatePayoutDialog } from './CreatePayoutDialog';
import { CreatePixPayoutDialog } from '../pix-out/CreatePixPayoutDialog';
import { PayoutStatusBadge } from './PayoutStatus';
import { payoutDestination } from './serverTexts';
import { networkText, rateText, shortHash, usdt } from './payoutFormat';
import '../payments/payments.css';
import './balances.css';

function BalanceCard({
  balance,
  onPayout,
  onPixPayout,
  minimum,
  retained,
}: {
  balance: BalanceDto;
  /** The total held back from live sales in this currency (rolling reserve), or undefined when nothing is held: it is NOT part of Available or Pending. */
  retained?: number | undefined;
  /** Undefined when the person's role cannot request withdrawals: the card then only shows the figures. */
  onPayout: (() => void) | undefined;
  /** BRL only: withdraw to a Pix key (ADR-0034). Undefined when the role cannot request withdrawals. */
  onPixPayout?: (() => void) | undefined;
  minimum: number;
}) {
  const { currency, available, pending } = balance;
  const canPayout = available >= minimum;
  return (
    <Card as="article" aria-label={t('{currency} balance', { currency })} className="balance-card">
      <CardHeader title={currency} subtitle={currencyName(currency)} level={2} />
      <CardBody>
        <dl className="balance-figures">
          <div>
            <dt>{t('Available')}</dt>
            <dd className="balance-main">{money(available, currency)}</dd>
          </div>
          <div>
            <dt>{t('Pending')}</dt>
            <dd className="balance-sub">{money(pending, currency)}</dd>
          </div>
        </dl>
        {retained !== undefined && (
          <div className="balance-retained" data-testid="retained">
            <dl className="balance-figures balance-figures-one">
              <div>
                <dt>{t('Retained')}</dt>
                <dd className="balance-sub">{money(retained, currency)}</dd>
              </div>
            </dl>
            <p className="muted small balance-retained-note">
              {t(
                'Held back from your sales for a period of up to 90 days. It can be used to cover chargebacks and is released automatically.',
              )}
            </p>
          </div>
        )}
        {onPayout && (
          <div className="row wrap balance-actions">
            <Button variant="primary" onClick={onPayout} disabled={!canPayout}>
              {t('Withdraw')}
            </Button>
            {onPixPayout && (
              <Button onClick={onPixPayout} disabled={available <= 0}>
                {t('Withdraw by Pix')}
              </Button>
            )}
            {!canPayout && (
              <span className="muted small">
                {available < 0
                  ? t('Your balance is negative until pending funds settle.')
                  : t('Withdrawals start at {amount}.', { amount: money(minimum, currency) })}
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
    header: t('Amount'),
    align: 'right',
    className: 'num',
    cell: (p) => (
      <div className="cell-stack">
        <b className="nowrap">{money(p.amount, p.currency)}</b>
        {p.exchangeRate && <span className="muted small nowrap">{t('at {rate}', { rate: rateText(p.exchangeRate) })}</span>}
        {p.rail === 'pix' && <span className="muted small nowrap">{t('Pix · no exchange')}</span>}
      </div>
    ),
  },
  {
    key: 'receive',
    header: t('You receive'),
    align: 'right',
    className: 'num',
    cell: (p) => (
      <div className="cell-stack">
        <b className="nowrap">{p.rail === 'pix' ? money(p.netAmount ?? 0, 'BRL') : usdt(p.usdtAmount)}</b>
        <span className="muted small nowrap">{t('fee {amount}', { amount: money(p.fee, p.rail === 'pix' ? 'BRL' : 'USD') })}</span>
      </div>
    ),
  },
  {
    key: 'status',
    header: t('Status'),
    cell: (p) => (
      <div className="cell-stack">
        {p.awaitingApproval ? <Badge tone="warn">{t('Awaiting approval')}</Badge> : <PayoutStatusBadge status={p.status} />}
        {p.failureReason && <span className="muted small">{tServer(p.failureReason)}</span>}
      </div>
    ),
  },
  {
    key: 'dest',
    header: t('Destination'),
    cell: (p) => (
      <div className="cell-stack">
        <span className="trunc">{payoutDestination(p.destination)}</span>
        {p.network && <span className="muted small">{networkText(p.network)}</span>}
        {p.rail === 'pix' && <span className="muted small">{t('Pix key')}</span>}
        {p.endToEndId && (
          <span className="hash-cell muted small">
            <span className="mono" title={p.endToEndId}>
              {shortHash(p.endToEndId)}
            </span>
            <CopyButton value={p.endToEndId} label={t('Copy end-to-end id')} size="sm" />
          </span>
        )}
        {p.txHash && (
          <span className="hash-cell muted small">
            <span className="mono" title={p.txHash}>
              {shortHash(p.txHash)}
            </span>
            <CopyButton value={p.txHash} label={t('Copy transaction hash')} size="sm" />
          </span>
        )}
      </div>
    ),
  },
  {
    key: 'created',
    header: tc('withdrawal', 'Requested'),
    cell: (p) => <span className="nowrap muted">{formatDateTime(p.createdAt)}</span>,
  },
  {
    key: 'actions',
    header: <span className="sr-only">{t('Actions')}</span>,
    align: 'right',
    cell: (p) =>
      onCancel && p.status === 'pending' ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onCancel(p)}
          aria-label={t('Cancel withdrawal of {amount}', { amount: money(p.amount, p.currency) })}
        >
          {t('Cancel')}
        </Button>
      ) : null,
  },
];

const bold = (c: string) => <b>{c}</b>;

const DEFAULT_MIN = 10_000; // shown until the terms are loaded; the server decides
const minimumOf = (terms: WithdrawalTerms | undefined, currency: Currency) => (terms ? withdrawalMinimum(terms, currency) : DEFAULT_MIN);

export function BalancesPage() {
  useDocumentTitle(t('Balances'));
  const { mode } = useMode();
  const balances = useBalances(mode);
  const payouts = usePayouts(mode);
  const { can } = useAccess();
  const retained = useRetained(mode, can('balances:read')); // live only; nothing is asked in test mode or without the balances permission
  const canSeeWallets = can('wallets:read');
  const mayWithdraw = can('payouts:request'); // other roles see the balances and the history, and are not offered to move money
  const termsQ = useWithdrawalTerms(mayWithdraw);
  const [payoutFor, setPayoutFor] = useState<Currency | null>(null);
  const [pixOpen, setPixOpen] = useState(false);
  const [toCancel, setToCancel] = useState<PayoutDto | null>(null);
  const columns = makeColumns(mayWithdraw ? setToCancel : undefined);
  const rows = payouts.data?.pages.flatMap((p) => p.data) ?? [];
  const inFlight = rows.some((p) => !isFinalPayout(p));
  const settlement = balances.data?.settlementDays ?? 2;
  const target = balances.data?.balances.find((b) => b.currency === payoutFor);
  // Every currency has its card (USD, EUR and BRL, which is paid with Pix): a merchant can always see the balance of a currency, empty or not.
  const shown = new Set<Currency>([
    ...offeredCurrencies(currenciesInUse({ balances: balances.data?.balances })),
    ...[...(retained.data ?? [])].filter(([, amount]) => amount > 0).map(([currency]) => currency),
  ]);

  return (
    <>
      <PageHeader
        title={t('Balances')}
        subtitle={mode === 'test' ? t('Sandbox balances. No real money moves.') : t('Your live balances and payouts.')}
      />

      <div className="stack-5 stack">
        {balances.isError ? (
          <ErrorState
            error={balances.error}
            onRetry={() => void balances.refetch()}
            retrying={balances.isFetching}
            title={t('We could not load your balances')}
          />
        ) : (
          <div className="grid cols-2">
            {balances.isPending ? (
              <>
                <BalanceSkeleton />
                <BalanceSkeleton />
              </>
            ) : (
              balances.data.balances
                .filter((b) => shown.has(b.currency))
                .map((b) => (
                  <BalanceCard
                    key={b.currency}
                    balance={b}
                    minimum={minimumOf(termsQ.data, b.currency)}
                    retained={retained.data?.get(b.currency)}
                    onPayout={mayWithdraw ? () => setPayoutFor(b.currency) : undefined}
                    {...(mayWithdraw && b.currency === 'BRL' ? { onPixPayout: () => setPixOpen(true) } : {})}
                  />
                ))
            )}
          </div>
        )}

        {mode === 'test' ? (
          <Banner tone="info" title={t('How settlement works (sandbox: about 2 minutes)')}>
            {rich(
              'The money from a successful payment first shows as <b>Pending</b> in your balance (not yet settled). In the sandbox it moves to <b>Available</b> after about 2 minutes, and then you can pay it out. In live mode settlement takes {settlement} days (T+{settlement}). Refunds reduce your available balance immediately. Test withdrawals are simulated, so no real money moves.',
              { b: bold },
              { settlement },
            )}
          </Banner>
        ) : (
          <Banner tone="info" title={t('How settlement works (T+{settlement})', { settlement })}>
            {canSeeWallets
              ? rich(
                  'The money from a successful payment first shows as <b>Pending</b> in your balance (not yet settled). After {settlement} days it moves to <b>Available</b>, and then you can withdraw it in USDT. A flat fee is deducted from each withdrawal. Refunds reduce your available balance immediately. Live withdrawals need two-factor authentication and an approved wallet: manage them in <link>Settings > Payouts</link>.',
                  { b: bold, link: (c) => <Link to="/settings?tab=payouts">{c}</Link> },
                  { settlement },
                )
              : rich(
                  'The money from a successful payment first shows as <b>Pending</b> in your balance (not yet settled). After {settlement} days it moves to <b>Available</b>, and then you can withdraw it in USDT. A flat fee is deducted from each withdrawal. Refunds reduce your available balance immediately. Live withdrawals need two-factor authentication and an approved wallet.',
                  { b: bold },
                  { settlement },
                )}
          </Banner>
        )}

        <section aria-labelledby="payouts-title" className="stack">
          <div className="row between wrap">
            <h2 id="payouts-title" className="section-head">
              {t('Withdrawals')}
            </h2>
            {inFlight && (
              <span className="muted small row" role="status">
                <span className="live-dot" aria-hidden="true" />
                {t('Updating automatically')}
              </span>
            )}
          </div>
          {payouts.isError && rows.length === 0 ? (
            <ErrorState
              error={payouts.error}
              onRetry={() => void payouts.refetch()}
              retrying={payouts.isFetching}
              title={t('We could not load your withdrawals')}
            />
          ) : (
            <>
              <DataTable
                caption={t('Withdrawals')}
                columns={columns}
                rows={payouts.isPending ? undefined : rows}
                loading={payouts.isPending}
                rowKey={(p) => p.id}
                empty={
                  <EmptyState
                    icon={null}
                    title={t('No withdrawals yet')}
                    description={
                      mode === 'live'
                        ? t('Your USDT withdrawals will be listed here.')
                        : t('Make a test withdrawal from your available balance to see how withdrawals progress.')
                    }
                  />
                }
              />
              {payouts.isError && (
                <ErrorState
                  error={payouts.error}
                  onRetry={() => void payouts.fetchNextPage()}
                  title={t('We could not load more withdrawals')}
                />
              )}
              {payouts.hasNextPage && (
                <div className="row end">
                  <Button
                    onClick={() => void payouts.fetchNextPage()}
                    loading={payouts.isFetchingNextPage}
                    loadingLabel={t('Loading more withdrawals')}
                  >
                    {t('Load more')}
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
          <CreatePixPayoutDialog
            open={pixOpen}
            onClose={() => setPixOpen(false)}
            available={balances.data?.balances.find((b) => b.currency === 'BRL')?.available ?? 0}
            mode={mode}
          />
        </>
      )}
    </>
  );
}
