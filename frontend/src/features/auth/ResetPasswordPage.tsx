import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { passwordSchema } from '@cashew/shared';
import { AuthCard } from '../../layouts/AuthLayout';
import { Banner, Button, LinkButton, PasswordInput } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useDocumentTitle, useSubmit } from '../../lib/hooks';
import { passwordFeedback } from './password';
import { PasswordStrength } from './PasswordStrength';
import { resetPassword } from './api';
import { tokenFromLocation } from './urlToken';

/** /reset-password#token=… (or the older ?token=…) — the token is moved into memory and removed from the URL right away. */
export function ResetPasswordPage() {
  useDocumentTitle('Choose a new password');
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const [initial] = useState(() => tokenFromLocation(hash, params));
  const token = useRef<string | null>(initial);
  const [hasToken] = useState(() => !!initial);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (params.has('token') || /(^|[#&])token=/.test(hash)) navigate('/reset-password', { replace: true });
  }, [params, hash, navigate]);

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const p = passwordSchema.safeParse(password);
    const fb = passwordFeedback(password);
    if (!p.success || !token.current) {
      setError(p.success ? undefined : p.error.issues[0]?.message);
      return;
    }
    if (fb.problem) {
      setError(fb.problem);
      return;
    }
    setError(undefined);
    try {
      await resetPassword(token.current, password);
      token.current = null;
      setPassword('');
      setDone(true);
    } catch (e) {
      if (!isApiError(e)) {
        setFormError('Something went wrong. Please try again.');
        return;
      }
      if (e.code === 'weak_password') setError(e.fields?.password ?? e.message);
      else {
        setFormError(e.message);
        if (e.code === 'token_invalid') token.current = null;
      }
    }
  });

  if (done) {
    return (
      <AuthCard icon="success" title="Password updated" subtitle="You have been signed out everywhere. Sign in with your new password.">
        <LinkButton to="/login" variant="primary" size="lg" block>
          Continue to sign in
        </LinkButton>
      </AuthCard>
    );
  }
  if (!hasToken || !token.current) {
    return (
      <AuthCard
        icon="lock"
        title="This reset link is not valid"
        subtitle={formError ?? 'It may have expired or already been used. Request a new one.'}
        footer={<Link to="/login">← Back to sign in</Link>}
      >
        <LinkButton to="/forgot-password" variant="primary" size="lg" block>
          Request a new link
        </LinkButton>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Choose a new password" subtitle="Use at least 12 characters. A passphrase of a few random words works well.">
      {formError && <Banner tone="bad">{formError}</Banner>}
      <form
        className="auth-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        <div className="stack stack-2">
          <PasswordInput
            label="New password"
            name="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setError(undefined);
            }}
            error={error}
            required
          />
          <PasswordStrength password={password} />
        </div>
        <Button type="submit" variant="primary" size="lg" block loading={pending} loadingLabel="Saving…">
          Update password
        </Button>
      </form>
    </AuthCard>
  );
}
