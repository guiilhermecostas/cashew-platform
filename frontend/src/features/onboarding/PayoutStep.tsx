import { useState } from 'react';
import { COUNTRIES, type BankAccountDto, type KycStateDto } from '@cashew/shared';
import { Banner, Button, ConfirmDialog } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { holderFromKyc } from '../bank-accounts/bank';
import { BankAccountForm } from '../bank-accounts/BankAccountForm';
import { BankAccountList } from '../bank-accounts/BankAccountList';
import { addBankAccount, deleteBankAccount } from './api';
import { StepShell } from './StepShell';

const MAX_ACCOUNTS = 5;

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
  const [adding, setAdding] = useState(kyc.bankAccounts.length === 0);
  const [toRemove, setToRemove] = useState<BankAccountDto | null>(null);
  const [removing, setRemoving] = useState(false);
  const full = kyc.bankAccounts.length >= MAX_ACCOUNTS;

  const remove = async () => {
    if (!toRemove) return;
    setRemoving(true);
    try {
      onSaved(await deleteBankAccount(toRemove.id));
      setToRemove(null);
      if (kyc.bankAccounts.length <= 1) setAdding(true);
    } catch (e) {
      setFormError(isApiError(e) ? e.message : 'Could not remove the account.');
      setToRemove(null);
    } finally {
      setRemoving(false);
    }
  };

  return (
    <StepShell
      title="Where should we send your money?"
      description="Add the bank account for your payouts. Account numbers are encrypted and only ever shown masked."
    >
      {kyc.bankAccounts.length > 0 && <BankAccountList accounts={kyc.bankAccounts} onRemove={setToRemove} />}
      {formError && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="bad">{formError}</Banner>
        </div>
      )}

      {adding && !full ? (
        <BankAccountForm
          defaultCurrency={kyc.country === 'US' ? 'USD' : 'EUR'}
          defaultHolder={holderFromKyc(kyc.details)}
          onSubmit={async (body) => {
            setFormError(null);
            onSaved(await addBankAccount(body));
            setAdding(false);
          }}
          {...(kyc.bankAccounts.length > 0 ? { onCancel: () => setAdding(false) } : {})}
        />
      ) : (
        <div className="row">
          <Button onClick={() => setAdding(true)} disabled={full}>
            Add another account
          </Button>
          {full && <span className="muted small">You can save up to {MAX_ACCOUNTS} accounts.</span>}
        </div>
      )}
      {kyc.country && (
        <p className="muted small" style={{ marginTop: 16 }}>
          Business registered in {COUNTRIES[kyc.country]}. Payouts are sent in the currency of the account you add.
        </p>
      )}

      <div className="step-actions">
        <Button onClick={onBack}>Back</Button>
        <div className="row">
          {!kyc.steps.payout && <span className="muted small">Add a bank account to continue.</span>}
          <Button variant="primary" disabled={!kyc.steps.payout} onClick={onNext}>
            Continue to review
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={!!toRemove}
        onClose={() => setToRemove(null)}
        onConfirm={remove}
        loading={removing}
        danger
        confirmLabel="Remove account"
        title="Remove this bank account?"
        description={toRemove ? `${toRemove.label} (${toRemove.accountHolder}) will no longer be used for payouts.` : undefined}
      />
    </StepShell>
  );
}
