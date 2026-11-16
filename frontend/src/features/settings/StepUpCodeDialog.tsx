import { useEffect, useState, type FormEvent } from 'react';
import { mfaCodeSchema } from '@cashew/shared';
import { Banner, Button, Dialog, Input, PasswordInput } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { reauth } from './api';
import { t } from '../../i18n';

export interface StepUpCodeDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  /** Runs after the password was accepted. Throw an ApiError to show it in the dialog. */
  run: (code: string) => Promise<void>;
}

/** Password re-confirmation + authenticator/backup code in one step (disable 2FA, regenerate backup codes). Both values are kept in memory only. */
export function StepUpCodeDialog({ open, onClose, title, description, confirmLabel, danger, run }: StepUpCodeDialogProps) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ password?: string; code?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) {
      setPassword('');
      setCode('');
      setErrors({});
      setFormError(null);
    }
  }, [open]);

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const cleaned = code.replace(/\s/g, '');
    const local: typeof errors = {};
    if (!password) local.password = t('Enter your password');
    if (!mfaCodeSchema.safeParse(cleaned).success) local.code = t('Enter a 6-digit code or a backup code');
    if (local.password || local.code) {
      setErrors(local);
      return;
    }
    setErrors({});
    try {
      await reauth(password);
    } catch (e) {
      if (isApiError(e) && e.code === 'invalid_credentials') setErrors({ password: t('That password is not correct.') });
      else setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
      return;
    }
    try {
      await run(cleaned);
      setPassword('');
      setCode('');
    } catch (e) {
      if (isApiError(e) && (e.code === 'mfa_invalid' || e.fields?.code)) setErrors({ code: t('That code is not valid. Try again.') });
      else setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant={danger ? 'danger' : 'primary'} type="submit" form="stepup-form" loading={pending} loadingLabel={t('Working…')}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        id="stepup-form"
        className="stack"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        {formError && <Banner tone="bad">{formError}</Banner>}
        <PasswordInput
          data-autofocus=""
          label={t('Password')}
          name="stepup-password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setErrors((x) => ({ ...x, password: undefined }));
          }}
          error={errors.password}
          required
        />
        <Input
          label={t('Authentication code')}
          name="stepup-code"
          autoComplete="one-time-code"
          inputMode="numeric"
          maxLength={16}
          autoCapitalize="none"
          spellCheck={false}
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setErrors((x) => ({ ...x, code: undefined }));
          }}
          error={errors.code}
          hint={t('The 6-digit code from your authenticator app, or one of your backup codes.')}
          required
        />
      </form>
    </Dialog>
  );
}
