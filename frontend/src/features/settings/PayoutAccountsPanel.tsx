import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { MAX_ACTIVE_PAYOUT_ACCOUNTS, type PayoutAccountDto } from '@cashew/shared';
import { Banner, Button, Card, CardBody, CardHeader, LinkButton, Skeleton } from '../../components/ui';
import { useAccess } from '../../lib/access';
import { useAuthedSession } from '../../lib/session';
import { getKyc, kycKey } from '../onboarding/api';
import { WalletList } from '../payout-wallets/WalletList';
import { suggestedWalletName } from '../payout-wallets/wallet';
import { AddPayoutAccountDialog } from './AddPayoutAccountDialog';
import { listPayoutAccounts, payoutAccountsKey } from './payoutAccountsApi';
import { RemovePayoutAccountDialog } from './RemovePayoutAccountDialog';
import './settings.css';

/**
 * Settings > Payouts. Withdrawals are paid in USDT to a wallet (a network and an address). After identity approval a wallet is added with an
 * authenticator code AND an e-mailed code and then waits for a manual review; only an approved wallet receives live withdrawals.
 */
export function PayoutAccountsPanel() {
  const { user, account: session } = useAuthedSession();
  const { can } = useAccess();
  const mayManage = can('wallets:manage'); // viewing the wallets and changing them are separate permissions
  const mayVerify = can('verification:manage');
  const q = useQuery({ queryKey: payoutAccountsKey, queryFn: listPayoutAccounts, staleTime: 0 });
  // the name from the verification details (suggested wallet name); best effort
  const kyc = useQuery({ queryKey: kycKey, queryFn: getKyc, staleTime: 60_000, enabled: session.kycStatus === 'approved' && mayVerify });
  const [adding, setAdding] = useState(false);
  const [toRemove, setToRemove] = useState<PayoutAccountDto | null>(null);

  const verified = session.kycStatus === 'approved';
  const twoFactor = user.mfaEnabled;
  const accounts = q.data?.data ?? [];
  const active = accounts.filter((a) => a.status !== 'rejected').length;
  const full = active >= MAX_ACTIVE_PAYOUT_ACCOUNTS;
  const canAdd = mayManage && verified && twoFactor && !full;

  return (
    <div className="settings">
      <Card>
        <CardHeader
          title="Payout wallets"
          subtitle="Where your live withdrawals are sent, in USDT. You can have up to 5 wallets. Addresses are encrypted and only ever shown masked."
        />
        <CardBody>
          <div className="stack">
            {!verified && (
              <Banner
                tone="info"
                actions={
                  mayVerify && (
                    <Link className="btn btn-sm" to="/onboarding">
                      Continue verification
                    </Link>
                  )
                }
              >
                Add your wallet during identity verification. Live withdrawals unlock once your identity is verified and the wallet is
                approved.
              </Banner>
            )}
            {mayManage && verified && !twoFactor && (
              <Banner
                tone="warn"
                title="Turn on two-step verification first"
                actions={
                  <LinkButton size="sm" to="/settings?tab=security">
                    Turn on two-step verification
                  </LinkButton>
                }
              >
                Adding or removing a wallet needs a code from your authenticator app, so nobody else can redirect your money.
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
                title="We couldn’t load your wallets"
                actions={
                  <Button size="sm" onClick={() => void q.refetch()}>
                    Try again
                  </Button>
                }
              >
                {q.error.message}
              </Banner>
            )}
            {q.data && accounts.length > 0 && (
              <WalletList accounts={accounts} detailed {...(verified && mayManage ? { onRemove: setToRemove } : {})} />
            )}
            {q.data && accounts.length === 0 && <p className="muted small payout-slot-note">No payout wallet yet.</p>}
            {q.data && verified && mayManage && (
              <div className="payout-slot-add">
                <Button variant="primary" size="sm" onClick={() => setAdding(true)} disabled={!canAdd}>
                  Add a wallet
                </Button>
                {full && <span className="muted small">You have {MAX_ACTIVE_PAYOUT_ACCOUNTS} wallets. Remove one to add another.</span>}
              </div>
            )}
            {q.data && (
              <p className="muted small" style={{ margin: 0 }}>
                A new wallet is checked by Cash.ew before it can receive live withdrawals, and it needs to be approved for a while before
                the first one. Test withdrawals are simulated: nothing is sent.
              </p>
            )}
            {q.data && can('balances:read') && accounts.some((a) => a.status === 'approved') && (
              <div>
                <Link className="btn btn-sm" to="/balances">
                  Go to Balances
                </Link>
              </div>
            )}
          </div>
        </CardBody>
      </Card>

      {mayManage && (
        <AddPayoutAccountDialog
          open={adding}
          defaultName={suggestedWalletName(kyc.data?.details ?? null)}
          onClose={() => setAdding(false)}
        />
      )}
      {mayManage && <RemovePayoutAccountDialog account={toRemove} onClose={() => setToRemove(null)} />}
    </div>
  );
}
