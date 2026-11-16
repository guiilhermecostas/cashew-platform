import { useState } from 'react';
import { MAX_ACTIVE_PAYOUT_ACCOUNTS, type KycStateDto, type PayoutAccountDto } from '@cashew/shared';
import { Banner, Button, ConfirmDialog } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { WalletForm } from '../payout-wallets/WalletForm';
import { WalletList } from '../payout-wallets/WalletList';
import { suggestedWalletName } from '../payout-wallets/wallet';
import { addPayoutAccount, deletePayoutAccount } from './api';
import { StepShell } from './StepShell';
import { t } from '../../i18n';

export function PayoutStep({
  kyc,
  onSaved,
  onBack,
  onNext,
}: {
  kyc: KycStateDto;
  onSaved: (k: KycStateDto) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const [adding, setAdding] = useState(kyc.payoutAccounts.length === 0);
  const [toRemove, setToRemove] = useState<PayoutAccountDto | null>(null);
  const [removing, setRemoving] = useState(false);
  const full = kyc.payoutAccounts.length >= MAX_ACTIVE_PAYOUT_ACCOUNTS;

  const remove = async () => {
    if (!toRemove) return;
    setRemoving(true);
    try {
      onSaved(await deletePayoutAccount(toRemove.id));
      setToRemove(null);
      if (kyc.payoutAccounts.length <= 1) setAdding(true);
    } catch (e) {
      setFormError(isApiError(e) ? e.message : t('Could not remove the wallet.'));
      setToRemove(null);
    } finally {
      setRemoving(false);
    }
  };

  return (
    <StepShell
      title={t('Where should we send your money?')}
      description={t(
        'Withdrawals are paid in USDT to a wallet you choose. Add the wallet and its network; the address is encrypted and only ever shown masked.',
      )}
    >
      {kyc.payoutAccounts.length > 0 && <WalletList accounts={kyc.payoutAccounts} onRemove={setToRemove} />}
      {formError && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="bad">{formError}</Banner>
        </div>
      )}

      {adding && !full ? (
        <WalletForm
          defaultName={suggestedWalletName(kyc.details)}
          onSubmit={async (body) => {
            setFormError(null);
            onSaved(await addPayoutAccount(body));
            setAdding(false);
          }}
          {...(kyc.payoutAccounts.length > 0 ? { onCancel: () => setAdding(false) } : {})}
        />
      ) : (
        <div className="row">
          <Button onClick={() => setAdding(true)} disabled={full}>
            {t('Add another wallet')}
          </Button>
          {full && <span className="muted small">{t('You can save up to {max} wallets.', { max: MAX_ACTIVE_PAYOUT_ACCOUNTS })}</span>}
        </div>
      )}
      <p className="muted small" style={{ marginTop: 16 }}>
        {t('You can add or change wallets later in Settings. A new wallet is reviewed before it can receive live withdrawals.')}
      </p>

      <div className="step-actions">
        <Button onClick={onBack}>{t('Back')}</Button>
        <div className="row">
          {!kyc.steps.payout && <span className="muted small">{t('Add a wallet to continue.')}</span>}
          <Button variant="primary" disabled={!kyc.steps.payout} onClick={onNext}>
            {t('Continue to review')}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={!!toRemove}
        onClose={() => setToRemove(null)}
        onConfirm={remove}
        loading={removing}
        danger
        confirmLabel={t('Remove wallet')}
        title={t('Remove this wallet?')}
        description={
          toRemove
            ? t('{name} ({label}) will no longer be used for withdrawals.', { name: toRemove.name, label: toRemove.label })
            : undefined
        }
      />
    </StepShell>
  );
}
