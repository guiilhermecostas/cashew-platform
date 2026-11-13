import { useState, type FormEvent } from 'react';
import { ChangePasswordRequestSchema } from '@cashew/shared';
import { Banner, Button, Card, CardBody, CardHeader, PasswordInput, useToast } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { useAuthedSession } from '../../lib/session';
import { passwordFeedback } from '../auth/password';
import { PasswordStrength } from '../auth/PasswordStrength';
import { validate } from '../auth/useZodForm';
import { useQueryClient } from '@tanstack/react-query';
import { changePassword, sessionsKey } from './api';

export function ChangePasswordCard() {
  const { user, refresh } = useAuthedSession();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const local: Record<string, string> = {};
    const parsed = validate(ChangePasswordRequestSchema, { currentPassword: cur, newPassword: next });
    if (parsed.errors) Object.assign(local, parsed.errors);
    if (!cur) local.currentPassword = 'Enter your current password';
    const fb = passwordFeedback(next, user);
    if (!local.newPassword && fb.problem) local.newPassword = fb.problem;
    if (!local.newPassword && next === cur) local.newPassword = 'Choose a password you have not used before';
    if (!local.confirm && confirm !== next) local.confirm = 'The passwords do not match';
    if (Object.keys(local).length || !parsed.data) {
      setErrors(local);
      return;
    }
    setErrors({});
    try {
      await changePassword(parsed.data);
      // The server rotated our session cookie and CSRF token and signed out every other device.
      await refresh();
      void qc.invalidateQueries({ queryKey: sessionsKey });
      setCur('');
      setNext('');
      setConfirm('');
      toast({ title: 'Password changed', description: 'Other devices were signed out.', tone: 'good' });
    } catch (e) {
      if (!isApiError(e)) {
        setFormError('Something went wrong. Please try again.');
        return;
      }
      if (e.code === 'invalid_credentials') setErrors({ currentPassword: 'That password is not correct.' });
      else if (e.fields && Object.keys(e.fields).length) {
        setErrors(e.fields);
        if (e.code === 'rate_limited' || e.code === 'account_locked') setFormError(e.message);
      } else setFormError(e.message);
    }
  });

  return (
    <Card>
      <CardHeader title="Password" subtitle="Changing your password signs you out everywhere else." />
      <CardBody>
        <form
          className="stack"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void submit();
          }}
          noValidate
        >
          {formError && <Banner tone="bad">{formError}</Banner>}
          <PasswordInput
            label="Current password"
            name="currentPassword"
            autoComplete="current-password"
            value={cur}
            onChange={(e) => {
              setCur(e.target.value);
              setErrors((x) => ({ ...x, currentPassword: '' }));
            }}
            error={errors.currentPassword || undefined}
            required
          />
          <div className="stack stack-2">
            <PasswordInput
              label="New password"
              name="newPassword"
              autoComplete="new-password"
              value={next}
              onChange={(e) => {
                setNext(e.target.value);
                setErrors((x) => ({ ...x, newPassword: '' }));
              }}
              error={errors.newPassword || undefined}
              required
            />
            <PasswordStrength password={next} email={user.email} firstName={user.firstName} lastName={user.lastName} />
          </div>
          <PasswordInput
            label="Confirm new password"
            name="confirmPassword"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value);
              setErrors((x) => ({ ...x, confirm: '' }));
            }}
            error={errors.confirm || undefined}
            required
          />
          <div>
            <Button type="submit" variant="primary" loading={pending} loadingLabel="Changing…">
              Change password
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
