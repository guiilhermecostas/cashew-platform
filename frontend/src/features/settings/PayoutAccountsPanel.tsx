import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { CURRENCIES, type BankAccountDto, type Currency } from '@cashew/shared';
import { Badge, Banner, Button, Card, CardBody, CardHeader, LinkButton, Skeleton } from '../../components/ui';
import { useAuthedSession } from '../../lib/session';
import { holderFromKyc } from '../bank-accounts/bank';
import { BANK_STATUS_LABEL, BANK_STATUS_TONE } from '../bank-accounts/BankAccountList';
import { getKyc, kycKey } from '../onboarding/api';
import { AddPayoutAccountDialog } from './AddPayoutAccountDialog';
import { listPayoutAccounts, payoutAccountsKey } from './payoutAccountsApi';
import { RemovePayoutAccountDialog } from './RemovePayoutAccountDialog';
import { formatDate } from '../../lib/format';
import './settings.css';

/**
 * Settings > Payouts. One payout account per currency. After identity approval an account is added with an authenticator code AND an e-mailed code and
 * then waits for a manual review; only an approved account receives live payouts.
 */
export function PayoutAccountsPanel() {
  const { user, account: session } = useAuthedSession();
  const q = useQuery({ queryKey: payoutAccountsKey, queryFn: listPayoutAccounts, staleTime: 0 });
  // legal name (suggested account holder) from the verification details; best effort
  const kyc = useQuery({ queryKey: kycKey, queryFn: getKyc, staleTime: 60_000, enabled: session.kycStatus === 'approved' });
  const [adding, setAdding] = useState<Currency | null>(null);
  const [toRemove, setToRemove] = useState<BankAccountDto | null>(null);

  const verified = session.kycStatus === 'approved';
  const twoFactor = user.mfaEnabled;
  const accounts = q.data?.data ?? [];
  const canAdd = verified && twoFactor;

  return (
    <div className="settings">
      <Card>
        <CardHeader
          title="Payout accounts"
          subtitle="Where your live payouts are sent: one account per currency. Account numbers are encrypted and only ever shown masked."
        />
        <CardBody>
          <div className="stack">
            {!verified && (
              <Banner
                tone="info"
                actions={
                  <Link className="btn btn-sm" to="/onboarding">
                    Continue verification
                  </Link>
                }
              >
                Add your payout account during identity verification. Live payouts unlock once your identity is verified and the account is
                approved.
              </Banner>
            )}
            {verified && !twoFactor && (
              <Banner
                tone="warn"
                title="Turn on two-step verification first"
                actions={
                  <LinkButton size="sm" to="/settings?tab=security">
                    Turn on two-step verification
                  </LinkButton>
                }
              >
                Adding or removing a payout account needs a code from your authenticator app, so nobody else can redirect your money.
              </Banner>
            )}
            {q.isPending && (
              <div className="stack stack-2" aria-busy="true">
                <Skeleton height={56} />
                <Skeleton height={56} />
              </div>
            )}
            {q.isError && (
              <Banner
                tone="bad"
                title="We couldn’t load your payout accounts"
                actions={
                  <Button size="sm" onClick={() => void q.refetch()}>
                    Try again
                  </Button>
                }
              >
                {q.error.message}
              </Banner>
            )}
            {q.data && (
              <ul className="payout-slots" aria-label="Payout accounts">
                {CURRENCIES.map((currency) => (
                  <CurrencySlot
                    key={currency}
                    currency={currency}
                    accounts={accounts.filter((a) => a.currency === currency)}
                    canAdd={canAdd}
                    verified={verified}
                    twoFactor={twoFactor}
                    onAdd={() => setAdding(currency)}
                    onRemove={setToRemove}
                  />
                ))}
              </ul>
            )}
            {q.data && (
              <p className="muted small" style={{ margin: 0 }}>
                A new account is checked by Cash.ew before it can receive live payouts. Test payouts always go to a simulated test bank.
              </p>
            )}
            {q.data && accounts.some((a) => a.status === 'approved') && (
              <div>
                <Link className="btn btn-sm" to="/balances">
                  Go to Balances
                </Link>
              </div>
            )}
          </div>
        </CardBody>
      </Card>

      <AddPayoutAccountDialog
        open={adding !== null}
        currency={adding ?? 'USD'}
        defaultHolder={holderFromKyc(kyc.data?.details ?? null) || `${user.firstName} ${user.lastName}`.trim()}
        onClose={() => setAdding(null)}
      />
      <RemovePayoutAccountDialog account={toRemove} onClose={() => setToRemove(null)} />
    </div>
  );
}

function CurrencySlot({
  currency,
  accounts,
  canAdd,
  verified,
  twoFactor,
  onAdd,
  onRemove,
}: {
  currency: Currency;
  accounts: BankAccountDto[];
  canAdd: boolean;
  verified: boolean;
  twoFactor: boolean;
  onAdd: () => void;
  onRemove: (a: BankAccountDto) => void;
}) {
  const active = accounts.find((a) => a.status !== 'rejected');
  const rejected = accounts.filter((a) => a.status === 'rejected');
  const hintId = `add-${currency}-hint`;
  return (
    <li className="payout-slot" aria-label={`${currency} payout account`}>
      <div className="payout-slot-head">
        <h3>{currency}</h3>
        {!active && verified && (
          <div className="payout-slot-add">
            <Button size="sm" variant="primary" onClick={onAdd} disabled={!canAdd} aria-describedby={!canAdd ? hintId : undefined}>
              Add {currency} payout account
            </Button>
            {!canAdd && (
              <span id={hintId} className="muted small">
                {!twoFactor ? 'Turn on two-step verification first.' : ''}
              </span>
            )}
          </div>
        )}
      </div>
      {active && <AccountRow account={active} onRemove={() => onRemove(active)} verified={verified} />}
      {active && <p className="muted small payout-slot-note">One payout account per currency. Remove it to add another.</p>}
      {!active && rejected.length === 0 && <p className="muted small payout-slot-note">No {currency} payout account yet.</p>}
      {rejected.map((a) => (
        <AccountRow key={a.id} account={a} onRemove={() => onRemove(a)} verified={verified} />
      ))}
    </li>
  );
}

function AccountRow({ account, onRemove, verified }: { account: BankAccountDto; onRemove: () => void; verified: boolean }) {
  return (
    <div className="bank-item">
      <div>
        <b>{account.label}</b>
        <span>
          {account.accountHolder} · Added {formatDate(account.createdAt)}
        </span>
        {account.status === 'rejected' && account.rejectionReason && (
          <span className="bank-reason">Not approved: {account.rejectionReason}</span>
        )}
        {account.status === 'in_review' && <span>Waiting for review. Live payouts unlock once it is approved.</span>}
      </div>
      <div className="bank-item-end">
        <Badge tone={BANK_STATUS_TONE[account.status]}>{BANK_STATUS_LABEL[account.status]}</Badge>
        {verified && (
          <Button size="sm" variant="ghost" onClick={onRemove} aria-label={`Remove account ${account.label}`}>
            Remove
          </Button>
        )}
      </div>
    </div>
  );
}
