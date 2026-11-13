import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { BankAccountDto } from '@cashew/shared';
import { Banner, Button, Dialog, Input, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { payoutReadinessKey } from '../balances/api';
import { PasswordConfirm } from './PasswordConfirm';
import { payoutAccountsKey, removePayoutAccount } from './payoutAccountsApi';

/** Removing an in-review or approved account needs an authenticator code (and a recent password); a rejected one is only dismissed. */
export function RemovePayoutAccountDialog({ account, onClose }: { account: BankAccountDto | null; onClose: () => void }) {
  return account ? <RemoveFlow account={account} onClose={onClose} /> : null;
}

function RemoveFlow({ account, onClose }: { account: BankAccountDto; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const needsCode = account.status !== 'rejected';
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [askPassword, setAskPassword] = useState(false);

  const run = async () => {
    setFormError(null);
    if (needsCode && !/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code from your authenticator app');
      return;
    }
    setError(undefined);
    try {
      const list = await removePayoutAccount(account.id, needsCode ? { totpCode: code } : undefined);
      qc.setQueryData(payoutAccountsKey, list);
      void qc.invalidateQueries({ queryKey: payoutReadinessKey });
      setCode('');
      toast({ title: needsCode ? 'Payout account removed' : 'Removed from the list', tone: 'good' });
      onClose();
    } catch (e) {
      if (isApiError(e) && e.code === 'recent_auth_required') {
        setAskPassword(true);
        return;
      }
      if (isApiError(e) && e.code === 'code_invalid') {
        setError('That code is not correct. Wait for a new code in your app and try again.');
        setCode('');
        return;
      }
      setFormError(isApiError(e) ? e.message : 'Something went wrong. Please try again.');
    }
  };
  const [submit, pending] = useSubmit(run);

  return (
    <Dialog
      open
      onClose={onClose}
      dismissable={false}
      title={needsCode ? 'Remove this payout account?' : 'Remove this rejected account?'}
      description={`${account.currency} · ${account.label} (${account.accountHolder})`}
      footer={
        askPassword ? undefined : (
          <>
            <Button onClick={onClose} data-autofocus={needsCode ? undefined : ''}>
              Cancel
            </Button>
            <Button variant="danger" type="submit" form="payout-remove-form" loading={pending} loadingLabel="Removing">
              Remove account
            </Button>
          </>
        )
      }
    >
      <div hidden={askPassword}>
        <form
          id="payout-remove-form"
          className="stack"
          aria-label="Remove payout account"
          noValidate
          autoComplete="off"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void submit();
          }}
        >
          {formError && <Banner tone="bad">{formError}</Banner>}
          <p className="muted" style={{ margin: 0 }}>
            {needsCode
              ? `New live ${account.currency} payouts will not be possible until you add a new account and it is approved. Payouts already requested are not affected. We will email you to confirm the change.`
              : 'It was not approved, so it cannot receive payouts. Removing it clears it from the list.'}
          </p>
          {needsCode && (
            <Input
              data-autofocus=""
              label="Authenticator code"
              name="totpCode"
              className="control-code mono"
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, ''));
                setError(undefined);
              }}
              error={error}
              hint="The 6-digit code your authenticator app shows right now."
              required
            />
          )}
        </form>
      </div>
      {askPassword && (
        <PasswordConfirm
          onCancel={() => setAskPassword(false)}
          onConfirmed={async () => {
            setAskPassword(false);
            await run();
          }}
        />
      )}
    </Dialog>
  );
}
