import { useState } from 'react';
import { PAYOUT_NETWORK_META, type AdminPayoutAccountAddressDto, type AdminPayoutAccountDto } from '@cashew/shared';
import { Button, CopyButton, Dialog } from '../../components/ui';
import { t } from '../../i18n';
import { revealPayoutAccountAddress } from './api';
import { StaffActionDialog } from './components';
import { useStaff } from './session';

/**
 * "Show address" on the row of an APPROVED wallet (ADR-0040): the full address (or Pix key) for whoever sends the money by hand. The lists only ever carry the
 * masked label; this asks for a fresh authenticator code, is recorded in the audit log, and the answer lives in this component's memory only: closing the
 * window forgets it. Shown to members who hold `payouts:process` (the server refuses everybody else).
 */
export function WalletAddressAction({ account }: { account: AdminPayoutAccountDto }) {
  const { can } = useStaff();
  const [asking, setAsking] = useState(false);
  const [shown, setShown] = useState<AdminPayoutAccountAddressDto | null>(null);
  if (account.status !== 'approved' || !can('payouts:process')) return null;
  const pix = account.kind === 'pix';
  const network = account.network ? PAYOUT_NETWORK_META[account.network].name : null;
  return (
    <>
      <Button
        size="sm"
        onClick={() => setAsking(true)}
        aria-label={pix ? t('Show the Pix key of {name}', { name: account.name }) : t('Show the address of {name}', { name: account.name })}
      >
        {pix ? t('Show Pix key') : t('Show address')}
      </Button>
      <StaffActionDialog
        open={asking}
        onClose={() => setAsking(false)}
        title={pix ? t('Show the Pix key') : t('Show the wallet address')}
        description={t('Showing the full address of {name} is recorded in the audit log. Use it to send the money by hand.', {
          name: account.name,
        })}
        confirmLabel={pix ? t('Show key') : t('Show address')}
        successTitle={t('Address shown')}
        run={async () => setShown(await revealPayoutAccountAddress(account.id))}
      />
      <Dialog
        open={!!shown}
        onClose={() => setShown(null)}
        title={pix ? t('Pix key of {name}', { name: account.name }) : t('Wallet address of {name}', { name: account.name })}
        description={t('Close this window when you are done: the address is not kept.')}
        footer={
          <Button variant="primary" onClick={() => setShown(null)} data-autofocus="">
            {t('Done')}
          </Button>
        }
      >
        {shown && (
          <div className="stack stack-2" role="status">
            {!pix && network && (
              <span className="muted small">
                {t('Network: {network}. A transfer on another network cannot be recovered.', { network })}
              </span>
            )}
            <div className="row" style={{ gap: 6 }}>
              <code className="mono" style={{ overflowWrap: 'anywhere' }}>
                {shown.address}
              </code>
              <CopyButton value={shown.address} label={pix ? t('Copy Pix key') : t('Copy wallet address')} size="sm" />
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}
