import { useState, type FormEvent } from 'react';
import { Banner, Button, PasswordInput } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { reauth } from './api';

/**
 * Inline step-up (POST /api/auth/reauth) for flows that already live in a dialog: a second dialog on top would fight the first one's focus trap
 * and the typed values would be lost. The password stays in this component's state only.
 */
export function PasswordConfirm({
  onConfirmed,
  onCancel,
  description = 'Changing where your payouts go is a sensitive action. Confirm your password to continue.',
}: {
  onConfirmed: () => void | Promise<void>;
  onCancel: () => void;
  description?: string;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [submit, pending] = useSubmit(async () => {
    if (!password) {
      setError('Enter your password');
      return;
    }
    setError(undefined);
    try {
      await reauth(password);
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
    await onConfirmed();
  });
  return (
    <form
      className="stack"
      aria-label="Confirm your password"
      noValidate
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Banner tone="info">{description}</Banner>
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
      <div className="row" style={{ gap: 8 }}>
        <Button type="submit" variant="primary" loading={pending} loadingLabel="Checking…">
          Confirm password
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
