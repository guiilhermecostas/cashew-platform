import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PAYOUT_NETWORK_META, type AnyPayoutAccountRequestBody, type PayoutAccountRequestResponse } from '@cashew/shared';
import { Banner, Button, Dialog, Icon, Input } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useCountdown, useSubmit } from '../../lib/hooks';
import { payoutReadinessKey } from '../balances/api';
import { WalletForm } from '../payout-wallets/WalletForm';
import { PixKeyForm } from '../pix-out/PixKeyForm';
import { PasswordConfirm } from './PasswordConfirm';
import { confirmPayoutAccount, payoutAccountsKey, resendPayoutCode, startPayoutAccount } from './payoutAccountsApi';
import { rich, t } from '../../i18n';

type Step = 'details' | 'password' | 'confirm' | 'done';
const SIX = /^\d{6}$/;

/**
 * Add a payout wallet after identity approval: (1) the wallet form, (2) an e-mailed code AND an authenticator code, (3) "submitted for review".
 * The request id returned by step 1 lives in this component's memory only. The typed address is cleared as soon as the request is stored server-side.
 */
export function AddPayoutAccountDialog({
  open,
  defaultName,
  kind = 'wallet',
  onClose,
}: {
  open: boolean;
  /** Suggested name. */
  defaultName: string;
  /** A USDT wallet (the default) or a Pix key (ADR-0034): the same two codes and the same review. */
  kind?: 'wallet' | 'pix';
  onClose: () => void;
}) {
  return open ? <AddFlow defaultName={defaultName} kind={kind} onClose={onClose} /> : null;
}

function AddFlow({ defaultName, kind, onClose }: { defaultName: string; kind: 'wallet' | 'pix'; onClose: () => void }) {
  const pix = kind === 'pix';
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
  const begin = async (body: AnyPayoutAccountRequestBody): Promise<boolean> => {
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
    if (!SIX.test(emailCode)) found.emailCode = t('Enter the 6-digit code from the e-mail');
    if (!SIX.test(totpCode)) found.totpCode = t('Enter the 6-digit code from your authenticator app');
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
        setNotice(e.status === 404 ? t('This request is no longer available. Please start again.') : e.message);
        setStep('details');
        return;
      }
      setTotpCode(''); // an authenticator code is single-use anyway
      setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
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
      setFormError(isApiError(e) ? e.message : t('Could not send a new code.'));
    }
  });

  const title =
    step === 'done'
      ? t('Submitted for review')
      : step === 'confirm'
        ? pix
          ? t('Confirm your Pix key')
          : t('Confirm your payout wallet')
        : pix
          ? t('Add a Pix key')
          : t('Add a payout wallet');
  const description =
    step === 'confirm'
      ? undefined
      : step === 'done'
        ? undefined
        : pix
          ? t('Choose the kind of key and enter it. For your security we will ask for two codes before the key is submitted for review.')
          : t(
              'Choose the network and enter the wallet address. For your security we will ask for two codes before the wallet is submitted for review.',
            );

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
            <Button onClick={onClose}>{t('Cancel')}</Button>
            <Button variant="primary" type="submit" form="payout-confirm-form" loading={submitting} loadingLabel={t('Confirming')}>
              {t('Confirm and submit')}
            </Button>
          </>
        ) : step === 'done' ? (
          <Button variant="primary" onClick={onClose} data-autofocus="">
            {t('Done')}
          </Button>
        ) : undefined
      }
    >
      {/* The wallet form stays mounted while the password is asked, so nothing typed is lost. */}
      <div hidden={step !== 'details' && step !== 'password'}>
        <div hidden={step !== 'details'}>
          {notice && (
            <div style={{ marginBottom: 12 }}>
              <Banner tone="warn">{notice}</Banner>
            </div>
          )}
          {pix ? (
            <PixKeyForm defaultName={defaultName} submitLabel={t('Continue')} onSubmit={begin} onCancel={onClose} />
          ) : (
            <WalletForm defaultName={defaultName} submitLabel={t('Continue')} onSubmit={begin} onCancel={onClose} />
          )}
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
          aria-label={pix ? t('Confirm Pix key') : t('Confirm payout wallet')}
          noValidate
          autoComplete="off"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="muted" style={{ margin: 0 }}>
            {rich(
              'We sent a {n}-digit code to <b>{email}</b>. Enter it below together with the code from your authenticator app to submit <b>{label}</b> for review.',
              { b: (c) => <b>{c}</b> },
              { n: request.codeLength, email: request.emailMasked, label: request.label },
            )}
          </p>
          {formError && <Banner tone="bad">{formError}</Banner>}
          <Input
            data-autofocus=""
            label={t('E-mail code')}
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
            label={t('Authenticator code')}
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
            hint={t('The 6-digit code your authenticator app shows right now.')}
            required
          />
          <div className="row wrap" style={{ gap: 8 }}>
            <Button
              size="sm"
              onClick={() => void resend()}
              disabled={cooldown.left > 0}
              loading={resending}
              loadingLabel={t('Sending code')}
            >
              {t('Send a new code')}
            </Button>
            <span className="muted small" role="status" aria-live="polite">
              {resent && t('A new code was sent. The previous one no longer works.') + ' '}
              {cooldown.left > 0 && t('You can ask for another code in {n} s.', { n: cooldown.left })}
            </span>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            {t('The code expires in 10 minutes. If you did not ask for this, do not enter anything and change your password.')}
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
              <b>{request.label}</b>
              <p className="muted" style={{ margin: '4px 0 0' }}>
                {request.network
                  ? rich(
                      'Your {network} wallet is now <b>in review</b>. Approval is a manual check: we will email you as soon as there is a decision. Live withdrawals can go to it once it is approved; test withdrawals are not affected.',
                      { b: (c) => <b>{c}</b> },
                      { network: PAYOUT_NETWORK_META[request.network].name },
                    )
                  : rich(
                      'Your Pix key is now <b>in review</b>. Approval is a manual check: we will email you as soon as there is a decision. Live Pix withdrawals can go to it once it is approved; test withdrawals are not affected.',
                      { b: (c) => <b>{c}</b> },
                    )}
              </p>
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}
