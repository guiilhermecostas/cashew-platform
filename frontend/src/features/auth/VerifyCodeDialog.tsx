import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { SIGNUP_CODE_LENGTH, type SignupStartResponse } from '@cashew/shared';
import { Button, Dialog, Input } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { mmss } from '../../lib/format';
import { useCountdown, useSubmit } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { digitsOnly, groupCode, secondsUntil } from './codeInput';
import { codeStepMessage } from './signupErrors';
import './auth.css';
import { rich, t, tn } from '../../i18n';

export interface VerifyCodeDialogProps {
  /** The pending registration returned by /signup/start. The id and the code live in memory only. */
  registration: SignupStartResponse;
  /** Esc, the close button or Cancel. */
  onClose: () => void;
  /** The registration is gone (expired): the page closes the dialog and shows a banner. */
  onExpired: () => void;
  /** "Use a different email". */
  onChangeEmail: () => void;
  /** A resend returned a fresh registration (new expiry / resend time, possibly a new id). */
  onResent: (next: SignupStartResponse) => void;
}

const minutesLeft = (expiresAt: string) => Math.max(1, Math.round(secondsUntil(expiresAt) / 60));

/** "Verify your email" pop-up: enter the 6-digit code to create the account. Wrong codes keep the dialog open. */
export function VerifyCodeDialog({ registration, onClose, onExpired, onChangeEmail, onResent }: VerifyCodeDialogProps) {
  const { verifySignup, resendSignup } = useSession();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const resendLeft = useCountdown(secondsUntil(registration.resendAvailableAt));
  const input = useRef<HTMLInputElement>(null);
  const expiresIn = useMemo(() => minutesLeft(registration.expiresAt), [registration.expiresAt]);
  const { start: armResend } = resendLeft;

  // Re-arm the countdown whenever a fresh registration (resend) arrives.
  useEffect(() => {
    armResend(secondsUntil(registration.resendAvailableAt));
  }, [registration.resendAvailableAt, armResend]);

  // After the expiry time the code is dead: hand over to the page, which asks the user to start again.
  useEffect(() => {
    const ms = Date.parse(registration.expiresAt) - Date.now();
    const timer = setTimeout(onExpired, Math.min(Math.max(0, ms), 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [registration.expiresAt, onExpired]);

  const [verify, verifying] = useSubmit(async (digits: string) => {
    setError(null);
    setNotice(null);
    try {
      await verifySignup({ registrationId: registration.registrationId, code: digits }); // the session guard then routes to /home
    } catch (err) {
      if (isApiError(err) && err.code === 'registration_expired') {
        onExpired();
        return;
      }
      setError(
        isApiError(err) && err.code === 'code_invalid' ? t("That code isn't right. Check the email and try again.") : codeStepMessage(err),
      );
      setCode('');
      input.current?.focus();
    }
  });

  const [resend, resending] = useSubmit(async () => {
    setError(null);
    setNotice(null);
    try {
      const next = await resendSignup(registration.registrationId);
      setCode('');
      onResent(next);
      setNotice(t('We sent a new code. The previous one no longer works.'));
      input.current?.focus();
    } catch (err) {
      if (isApiError(err) && err.code === 'registration_expired') {
        onExpired();
        return;
      }
      if (isApiError(err) && err.status === 429 && err.retryAfter) armResend(err.retryAfter);
      setError(codeStepMessage(err));
    }
  });

  const change = (raw: string) => {
    const digits = digitsOnly(raw);
    setCode(digits);
    if (error) setError(null);
    if (digits.length === SIGNUP_CODE_LENGTH) void verify(digits); // auto-submit; useSubmit blocks double submission
  };
  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    change(e.clipboardData.getData('text'));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (code.length === SIGNUP_CODE_LENGTH) void verify(code);
    else setError(t('Enter the {n}-digit code.', { n: SIGNUP_CODE_LENGTH }));
  };

  return (
    <Dialog
      open
      onClose={onClose}
      dismissable={false}
      title={t('Verify your email')}
      description={t('We sent a {n}-digit code to {email}.', { n: registration.codeLength, email: registration.emailMasked })}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" form="verify-code-form" variant="primary" loading={verifying} loadingLabel={t('Verifying…')}>
            {t('Verify and create account')}
          </Button>
        </>
      }
    >
      <form id="verify-code-form" className="stack" onSubmit={submit} noValidate>
        <div className="code-field">
          <Input
            ref={input}
            data-autofocus=""
            label={t('Verification code')}
            name="otp"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9 ]*"
            maxLength={SIGNUP_CODE_LENGTH + 1}
            placeholder="000 000"
            value={groupCode(code)}
            onChange={(e) => change(e.target.value)}
            onPaste={onPaste}
            readOnly={verifying}
            error={error ?? undefined}
            hint={tn(expiresIn, 'The code expires in {n} minute.', 'The code expires in {n} minutes.')}
          />
        </div>
        <div aria-live="polite" className="small muted">
          {notice}
        </div>
        <div className="code-meta">
          <div className="code-actions">
            <button
              type="button"
              className="link-btn"
              onClick={() => void resend()}
              disabled={resendLeft.left > 0 || resending || verifying}
            >
              {resendLeft.left > 0 ? (
                <>
                  {rich(
                    'Resend code in <num>{time}</num>',
                    { num: (c) => <span className="num">{c}</span> },
                    { time: mmss(resendLeft.left) },
                  )}
                </>
              ) : (
                t('Resend code')
              )}
            </button>
            <button type="button" className="link-btn" onClick={onChangeEmail}>
              {t('Use a different email')}
            </button>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            {rich("Can't find it? Check your spam folder. Already have an account? <link>Sign in</link>", {
              link: (c) => <Link to="/login">{c}</Link>,
            })}
          </p>
        </div>
      </form>
    </Dialog>
  );
}
