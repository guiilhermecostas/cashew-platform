import { useState, type FormEvent } from 'react';
import { Banner, Button, Dialog, PasswordInput } from '../../components/ui';
import { isApiError, post } from '../../lib/api';

export interface ReauthDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called once the password has been confirmed (the step-up window is open for 10 minutes). */
  onConfirmed: () => void;
}

/** Step-up authentication: confirms the password (POST /api/auth/reauth). The password lives only in this component's state. */
export function ReauthDialog({ open, ...rest }: ReauthDialogProps) {
  return open ? <ReauthBody {...rest} /> : null;
}

function ReauthBody({ onClose, onConfirmed }: Omit<ReauthDialogProps, 'open'>) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    if (!password) {
      setError('Enter your password.');
      return;
    }
    setPending(true);
    setError(undefined);
    try {
      await post('/api/auth/reauth', { password }, { expect401: true });
      setPassword('');
      onConfirmed();
    } catch (err) {
      setError(
        isApiError(err) && err.code === 'invalid_credentials'
          ? 'That password is not correct.'
          : isApiError(err)
            ? err.message
            : 'Could not confirm your password.',
      );
      setPassword('');
      setPending(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      dismissable={false}
      title="Confirm it's you"
      description="For your security, confirm your password to continue with this payout."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="reauth-form" loading={pending} loadingLabel="Confirming">
            Confirm password
          </Button>
        </>
      }
    >
      <form id="reauth-form" className="stack" onSubmit={(e) => void submit(e)} noValidate>
        {error && <Banner tone="bad">{error}</Banner>}
        <PasswordInput
          label="Password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          data-autofocus
        />
      </form>
    </Dialog>
  );
}
