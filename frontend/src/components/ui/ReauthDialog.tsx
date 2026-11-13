import { useEffect, useState, type FormEvent } from 'react';
import { OkSchema } from '@cashew/shared';
import { isApiError, post } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { Button } from './Button';
import { PasswordInput } from './Input';
import { Dialog } from './Overlay';

export interface ReauthDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called after the API accepted the password (step-up window is open). Retry the protected action here. */
  onSuccess: () => void | Promise<void>;
  title?: string;
  description?: string;
}

/** Step-up authentication: asks for the account password and calls POST /api/auth/reauth. The password lives in memory only and is cleared on close. */
export function ReauthDialog({
  open,
  onClose,
  onSuccess,
  title = 'Confirm your password',
  description = 'For your security, confirm your password to continue.',
}: ReauthDialogProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();
  useEffect(() => {
    if (!open) {
      setPassword('');
      setError(undefined);
    }
  }, [open]);

  const [submit, pending] = useSubmit(async () => {
    if (!password) {
      setError('Enter your password');
      return;
    }
    setError(undefined);
    try {
      await post('/api/auth/reauth', { password }, { schema: OkSchema, expect401: true });
    } catch (e) {
      setError(
        isApiError(e)
          ? e.code === 'invalid_credentials'
            ? 'That password is not correct.'
            : e.message
          : 'Something went wrong. Please try again.',
      );
      return;
    }
    setPassword('');
    await onSuccess();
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
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="reauth-form" loading={pending} loadingLabel="Checking…">
            Confirm
          </Button>
        </>
      }
    >
      <form
        id="reauth-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        <PasswordInput
          data-autofocus=""
          label="Password"
          name="reauth-password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError(undefined);
          }}
          error={error}
          required
        />
      </form>
    </Dialog>
  );
}
