import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { StaffPasswordChangeSchema } from '@cashew/shared';
import { Banner, Button, Input, PasswordInput } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { PasswordStrength } from '../auth/PasswordStrength';
import { StaffCard } from './AuthShell';
import { ADMIN_HOME } from './guards';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';

/** Shown before anything else after a first sign-in with a temporary password. */
export function PasswordPage() {
  useAdminTitle('Choose a new password');
  const { staff, session, changePassword, logout } = useStaff();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<Partial<Record<'currentPassword' | 'newPassword' | 'confirm' | 'code', string>>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const e: typeof errors = {};
    if (!current) e.currentPassword = 'Enter your current password';
    if (next !== confirm) e.confirm = 'The two passwords do not match';
    const parsed = StaffPasswordChangeSchema.safeParse({ currentPassword: current, newPassword: next, code: code.trim() });
    if (!parsed.success)
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] === 'newPassword' ? 'newPassword' : issue.path[0] === 'code' ? 'code' : 'currentPassword';
        e[key] ??= issue.message;
      }
    setErrors(e);
    if (!parsed.success || Object.keys(e).length > 0) return;
    try {
      await changePassword(parsed.data);
      setCurrent('');
      setNext('');
      setConfirm('');
      navigate(ADMIN_HOME, { replace: true });
    } catch (err) {
      if (isApiError(err) && err.fields) {
        setErrors({
          ...(err.fields.currentPassword ? { currentPassword: err.fields.currentPassword } : {}),
          ...(err.fields.newPassword ? { newPassword: err.fields.newPassword } : {}),
          ...(err.fields.code ? { code: err.fields.code } : {}),
        });
      }
      setFormError(isApiError(err) ? err.message : 'Something went wrong. Please try again.');
      setCode('');
    }
  });

  return (
    <StaffCard
      title="Choose a new password"
      subtitle={
        session?.mustChangePassword
          ? 'You signed in with a temporary password. Replace it before you continue.'
          : 'Confirm with your current password and a fresh authenticator code.'
      }
      footer={
        <button type="button" className="link-btn" onClick={() => void logout().then(() => navigate('/admin/login', { replace: true }))}>
          Sign out
        </button>
      }
    >
      {formError && <Banner tone="bad">{formError}</Banner>}
      <form
        className="auth-form"
        noValidate
        onSubmit={(ev: FormEvent) => {
          ev.preventDefault();
          void submit();
        }}
      >
        <PasswordInput
          label="Current password"
          name="current-password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          error={errors.currentPassword}
          required
        />
        <div className="stack stack-2">
          <PasswordInput
            label="New password"
            name="new-password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            error={errors.newPassword}
            required
          />
          <PasswordStrength password={next} {...(staff ? { email: staff.email } : {})} />
        </div>
        <PasswordInput
          label="Confirm new password"
          name="confirm-password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={errors.confirm}
          required
        />
        <Input
          label="Authenticator code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          className="control-code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          error={errors.code}
          required
        />
        <Button type="submit" variant="primary" block loading={pending} loadingLabel="Saving…">
          Save password
        </Button>
      </form>
    </StaffCard>
  );
}
