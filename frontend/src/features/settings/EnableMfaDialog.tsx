import { useEffect, useState, type FormEvent } from 'react';
import { totpCodeSchema } from '@cashew/shared';
import { Banner, Button, CopyButton, Dialog, Input, PasswordInput } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { mfaEnable, mfaSetup, reauth } from './api';
import './settings.css';
import { t, tServer } from '../../i18n';

interface Setup {
  secret: string;
  qrDataUrl: string;
}

/** Chunks "ABCDEFGH…" into groups of 4 for easier manual entry. */
export const groupSecret = (s: string) => s.replace(/(.{4})/g, '$1 ').trim();

/**
 * Enable two-factor authentication: 1) confirm password, 2) scan QR + enter code. The secret, QR and code live in this
 * component's memory only and are dropped when the dialog closes. Backup codes are handed to the parent via `onEnabled`.
 */
export function EnableMfaDialog({
  open,
  onClose,
  onEnabled,
}: {
  open: boolean;
  onClose: () => void;
  onEnabled: (backupCodes: string[]) => void | Promise<void>;
}) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<Setup | null>(null);
  const [errors, setErrors] = useState<{ password?: string; code?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) {
      setPassword('');
      setCode('');
      setSetup(null);
      setErrors({});
      setFormError(null);
    }
  }, [open]);

  const [confirmPassword, confirming] = useSubmit(async () => {
    setFormError(null);
    if (!password) {
      setErrors({ password: t('Enter your password') });
      return;
    }
    setErrors({});
    try {
      await reauth(password);
      setPassword('');
      setSetup(await mfaSetup());
    } catch (e) {
      if (isApiError(e) && e.code === 'invalid_credentials') setErrors({ password: t('That password is not correct.') });
      else setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });

  const [enable, enabling] = useSubmit(async () => {
    setFormError(null);
    const parsed = totpCodeSchema.safeParse(code.replace(/\s/g, ''));
    if (!parsed.success) {
      setErrors({ code: t('Enter the 6-digit code from your app') });
      return;
    }
    setErrors({});
    try {
      const res = await mfaEnable(parsed.data);
      setSetup(null);
      setCode('');
      await onEnabled(res.backupCodes);
    } catch (e) {
      if (isApiError(e) && e.code === 'recent_auth_required') {
        setSetup(null);
        setFormError(t('Your password confirmation expired. Please confirm it again.'));
        return;
      }
      if (isApiError(e) && (e.code === 'mfa_invalid' || e.fields?.code)) {
        if (e.message.toLowerCase().includes('start the setup') || e.message === tServer('Start the setup again to get a new QR code.')) {
          setSetup(null);
          setFormError(e.message);
          return;
        }
        setErrors({ code: t('That code is not valid. Check your app and try again.') });
        setCode('');
        return;
      }
      setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });

  const step2 = !!setup;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissable={false}
      title={step2 ? t('Set up your authenticator app') : t('Turn on two-factor authentication')}
      description={
        step2
          ? t('Scan the QR code with an authenticator app such as 1Password, Authy or Google Authenticator.')
          : t('First, confirm your password.')
      }
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          {step2 ? (
            <Button variant="primary" type="submit" form="mfa-enable-form" loading={enabling} loadingLabel={t('Verifying…')}>
              {t('Turn on')}
            </Button>
          ) : (
            <Button variant="primary" type="submit" form="mfa-password-form" loading={confirming} loadingLabel={t('Checking…')}>
              {t('Continue')}
            </Button>
          )}
        </>
      }
    >
      {formError && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="bad">{formError}</Banner>
        </div>
      )}
      {!step2 ? (
        <form
          id="mfa-password-form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void confirmPassword();
          }}
          noValidate
        >
          <PasswordInput
            data-autofocus=""
            label={t('Password')}
            name="mfa-password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setErrors({});
            }}
            error={errors.password}
            required
          />
        </form>
      ) : (
        <form
          id="mfa-enable-form"
          className="stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void enable();
          }}
          noValidate
        >
          <div className="qr-wrap">
            <img className="qr" src={setup.qrDataUrl} width={192} height={192} alt={t('QR code for your authenticator app')} />
            <div className="stack stack-2" style={{ justifyItems: 'center', textAlign: 'center' }}>
              <span className="small muted">{t('Can’t scan? Enter this key manually:')}</span>
              <div className="manual-key" role="group" aria-label={t('Setup key')}>
                <code>{groupSecret(setup.secret)}</code>
                <CopyButton value={setup.secret} label={t('Copy setup key')} />
              </div>
            </div>
          </div>
          <Input
            data-autofocus=""
            label={t('6-digit code')}
            name="otp"
            className="control-code"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={7}
            placeholder="000000"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/[^\d\s]/g, ''));
              setErrors({});
            }}
            error={errors.code}
            hint={t('Enter the code your app shows to finish setup.')}
            required
          />
        </form>
      )}
    </Dialog>
  );
}
