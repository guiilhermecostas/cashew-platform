import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { BankAccountRequest, PayoutAccountRequestResponse } from '@cashew/shared';
import { Banner, Button, Dialog, Icon, Input } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useCountdown, useSubmit } from '../../lib/hooks';
import { payoutReadinessKey } from '../balances/api';
import { BankAccountForm, type BankCurrency } from '../bank-accounts/BankAccountForm';
import { PasswordConfirm } from './PasswordConfirm';
import { confirmPayoutAccount, payoutAccountsKey, resendPayoutCode, startPayoutAccount } from './payoutAccountsApi';

type Step = 'details' | 'password' | 'confirm' | 'done';
const SIX = /^\d{6}$/;

/**
 * Add a payout account after identity approval: (1) the bank form, (2) an e-mailed code AND an authenticator code, (3) "submitted for review".
 * The request id returned by step 1 lives in this component's memory only. Typed numbers are cleared as soon as the request is stored server-side.
 */
export function AddPayoutAccountDialog({
  open,
  currency,
  defaultHolder,
  onClose,
}: {
  open: boolean;
  currency: BankCurrency;
  /** Suggested account holder (legal name from verification, else the profile name). */
  defaultHolder: string;
  onClose: () => void;
}) {
  return open ? <AddFlow currency={currency} defaultHolder={defaultHolder} onClose={onClose} /> : null;
}

function AddFlow({ currency, defaultHolder, onClose }: { currency: BankCurrency; defaultHolder: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>('details');
  const [request, setRequest] = useState<PayoutAccountRequestResponse | null>(null);
  const [retry, setRetry] = useState<(() => Promise<void>) | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [emailCode, setEmailCode] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const cooldown = useCountdown(0);

  useEffect(() => {
    if (request) cooldown.start((Date.parse(request.resendAvailableAt) - Date.now()) / 1000);
  }, [request]); // eslint-disable-line react-hooks/exhaustive-deps

  // move focus to the first field of the step that just appeared (the dialog only focuses once, when it opens)
  useEffect(() => {
    if (step === 'confirm') document.querySelector<HTMLElement>('#payout-confirm-form [data-autofocus]')?.focus();
  }, [step]);

  const refresh = () =>
    Promise.all([qc.invalidateQueries({ queryKey: payoutAccountsKey }), qc.invalidateQueries({ queryKey: payoutReadinessKey })]);

  /** Step 1. Resolves false when the password has to be confirmed first (the typed values stay where they are). */
  const begin = async (body: BankAccountRequest): Promise<boolean> => {
    try {
      const r = await startPayoutAccount(body);
      setRequest(r);
      setNotice(null);
      setStep('confirm');
      return true;
    } catch (e) {
      if (isApiError(e) && e.code === 'recent_auth_required') {
        setRetry(() => async () => void (await begin(body)));
        setStep('password');
        return false;
      }
      throw e;
    }
  };

  const [submit, submitting] = useSubmit(async () => {
    if (!request) return;
    const found: Record<string, string> = {};
    if (!SIX.test(emailCode)) found.emailCode = 'Enter the 6-digit code from the e-mail';
    if (!SIX.test(totpCode)) found.totpCode = 'Enter the 6-digit code from your authenticator app';
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length) return;
    try {
      await confirmPayoutAccount(request.requestId, { emailCode, totpCode });
      setEmailCode('');
      setTotpCode('');
      setStep('done');
      void refresh();
    } catch (e) {
      if (isApiError(e) && (e.code === 'request_expired' || e.status === 404)) {
        setRequest(null);
        setEmailCode('');
        setTotpCode('');
        setNotice(e.status === 404 ? 'This request is no longer available. Please start again.' : e.message);
        setStep('details');
        return;
      }
      setTotpCode(''); // an authenticator code is single-use anyway
      setFormError(isApiError(e) ? e.message : 'Something went wrong. Please try again.');
    }
  });

  const [resend, resending] = useSubmit(async () => {
    if (!request) return;
    setFormError(null);
    try {
      setRequest(await resendPayoutCode(request.requestId));
      setResent(true);
    } catch (e) {
      if (isApiError(e) && e.code === 'request_expired') {
        setRequest(null);
        setNotice(e.message);
        setStep('details');
        return;
      }
      setFormError(isApiError(e) ? e.message : 'Could not send a new code.');
    }
  });

  const title =
    step === 'done'
      ? 'Submitted for review'
      : step === 'confirm'
        ? `Confirm your ${currency} payout account`
        : `Add ${currency} payout account`;
  const description =
    step === 'confirm'
      ? undefined
      : step === 'done'
        ? undefined
        : 'Enter the bank details. For your security we will ask for two codes before the account is submitted for review.';

  return (
    <Dialog
      open
      onClose={onClose}
      dismissable={false}
      title={title}
      {...(description ? { description } : {})}
      footer={
        step === 'confirm' ? (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" type="submit" form="payout-confirm-form" loading={submitting} loadingLabel="Confirming">
              Confirm and submit
            </Button>
          </>
        ) : step === 'done' ? (
          <Button variant="primary" onClick={onClose} data-autofocus="">
            Done
          </Button>
        ) : undefined
      }
    >
      {/* The bank form stays mounted while the password is asked, so nothing typed is lost. */}
      <div hidden={step !== 'details' && step !== 'password'}>
        <div hidden={step !== 'details'}>
          {notice && (
            <div style={{ marginBottom: 12 }}>
              <Banner tone="warn">{notice}</Banner>
            </div>
          )}
          <BankAccountForm
            lockedCurrency={currency}
            defaultHolder={defaultHolder}
            submitLabel="Continue"
            onSubmit={begin}
            onCancel={onClose}
          />
        </div>
        {step === 'password' && (
          <PasswordConfirm
            onCancel={() => {
              setRetry(null);
              setStep('details');
            }}
            onConfirmed={async () => {
              const again = retry;
              setRetry(null);
              setStep('details');
              await again?.();
            }}
          />
        )}
      </div>

      {step === 'confirm' && request && (
        <form
          id="payout-confirm-form"
          className="stack"
          aria-label="Confirm payout account"
          noValidate
          autoComplete="off"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="muted" style={{ margin: 0 }}>
            We sent a {request.codeLength}-digit code to <b>{request.emailMasked}</b>. Enter it below together with the code from your
            authenticator app to submit <b>{request.label}</b> ({request.currency}) for review.
          </p>
          {formError && <Banner tone="bad">{formError}</Banner>}
          <Input
            data-autofocus=""
            label="E-mail code"
            name="emailCode"
            className="control-code mono"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            placeholder="000000"
            value={emailCode}
            onChange={(e) => {
              setEmailCode(e.target.value.replace(/\D/g, ''));
              setErrors((x) => ({ ...x, emailCode: '' }));
            }}
            error={errors.emailCode || undefined}
            required
          />
          <Input
            label="Authenticator code"
            name="totpCode"
            className="control-code mono"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            placeholder="000000"
            value={totpCode}
            onChange={(e) => {
              setTotpCode(e.target.value.replace(/\D/g, ''));
              setErrors((x) => ({ ...x, totpCode: '' }));
            }}
            error={errors.totpCode || undefined}
            hint="The 6-digit code your authenticator app shows right now."
            required
          />
          <div className="row wrap" style={{ gap: 8 }}>
            <Button size="sm" onClick={() => void resend()} disabled={cooldown.left > 0} loading={resending} loadingLabel="Sending code">
              Send a new code
            </Button>
            <span className="muted small" role="status" aria-live="polite">
              {resent && 'A new code was sent. The previous one no longer works. '}
              {cooldown.left > 0 && `You can ask for another code in ${cooldown.left} s.`}
            </span>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            The code expires in 10 minutes. If you did not ask for this, do not enter anything and change your password.
          </p>
        </form>
      )}

      {step === 'done' && request && (
        <div className="stack" role="status">
          <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
            <span className="req-ok" style={{ flex: 'none' }}>
              <Icon name="success" size={22} />
            </span>
            <div>
              <b>
                {request.currency} · {request.label}
              </b>
              <p className="muted" style={{ margin: '4px 0 0' }}>
                Your payout account is now <b>in review</b>. Approval is a manual check: we will email you as soon as there is a decision.
                Live {request.currency} payouts unlock once it is approved; test payouts are not affected.
              </p>
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}
