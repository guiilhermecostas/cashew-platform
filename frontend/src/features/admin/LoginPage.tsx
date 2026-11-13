import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { emailSchema } from '@cashew/shared';
import { Banner, Button, Input, PasswordInput } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { mmss } from '../../lib/format';
import { useCountdown, useSubmit } from '../../lib/hooks';
import { StaffCard } from './AuthShell';
import { safeAdminNext } from './guards';
import { useAdminTitle } from './hooks';
import { useStaff } from './session';

interface Challenge {
  id: string;
  expiresAt: string;
}

/** Step 2: the 6-digit authenticator code. */
function CodeStep({ challenge, onBack }: { challenge: Challenge; onBack: (message?: string) => void }) {
  const { verifyMfa } = useStaff();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const lock = useCountdown(0);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => ref.current?.focus(), []);
  // The challenge only lives a few minutes.
  useEffect(() => {
    const t = setTimeout(
      () => onBack('That sign-in attempt expired. Please start again.'),
      Math.max(0, Date.parse(challenge.expiresAt) - Date.now()),
    );
    return () => clearTimeout(t);
  }, [challenge.expiresAt, onBack]);

  const [submit, pending] = useSubmit(async () => {
    setError(null);
    const value = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(value)) {
      setError('Enter the 6-digit code.');
      return;
    }
    try {
      await verifyMfa({ challengeId: challenge.id, code: value });
      navigate(safeAdminNext(params.get('next')), { replace: true });
    } catch (err) {
      if (!isApiError(err)) setError('Something went wrong. Please try again.');
      else if (err.code === 'token_invalid') onBack(err.message);
      else if (err.code === 'account_locked' || err.code === 'rate_limited') {
        lock.start(err.retryAfter ?? 60);
        setError(null);
      } else setError(err.message);
      setCode('');
      ref.current?.focus();
    }
  });
  const locked = lock.left > 0;

  return (
    <StaffCard
      title="Two-step verification"
      subtitle="Open your authenticator app and enter the 6-digit code."
      footer={
        <button type="button" className="link-btn" onClick={() => onBack()}>
          ← Back to sign in
        </button>
      }
    >
      {locked && (
        <Banner tone="warn" title="Too many attempts">
          Try again in <b className="num">{mmss(lock.left)}</b>.
        </Banner>
      )}
      <form
        className="auth-form"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input
          ref={ref}
          label="Authenticator code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={7}
          className="control-code"
          value={code}
          onChange={(e) => {
            setCode(e.target.value.replace(/[^\d\s]/g, ''));
            setError(null);
          }}
          error={error ?? undefined}
          required
        />
        <Button type="submit" variant="primary" block loading={pending} loadingLabel="Verifying…" disabled={locked}>
          Verify and sign in
        </Button>
      </form>
    </StaffCard>
  );
}

export function LoginPage() {
  useAdminTitle('Sign in');
  const { login, expired } = useStaff();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const lock = useCountdown(0);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => emailRef.current?.focus(), []);

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const e = emailSchema.safeParse(email);
    const next: typeof errors = {};
    if (!e.success) next.email = email.trim() ? 'Enter a valid email address' : 'Enter your email address';
    if (!password) next.password = 'Enter your password';
    setErrors(next);
    if (next.email || next.password || !e.success) return;
    try {
      const res = await login({ email: e.data, password });
      setChallenge({ id: res.challengeId, expiresAt: res.expiresAt });
      setPassword('');
    } catch (err) {
      if (isApiError(err) && (err.code === 'account_locked' || err.code === 'rate_limited')) {
        lock.start(err.retryAfter ?? 60);
        return;
      }
      setFormError(isApiError(err) ? err.message : 'Something went wrong. Please try again.');
    }
  });

  if (challenge)
    return (
      <CodeStep
        challenge={challenge}
        onBack={(msg) => {
          setChallenge(null);
          setFormError(msg ?? null);
        }}
      />
    );

  const locked = lock.left > 0;
  return (
    <StaffCard title="Sign in" subtitle="Use your staff account. You will be asked for an authenticator code next.">
      {expired && !formError && (
        <Banner tone="info" title="You were signed out">
          Your session ended. Sign in again to continue.
        </Banner>
      )}
      {locked && (
        <Banner tone="warn" title="Too many attempts">
          Try again in <b className="num">{mmss(lock.left)}</b>.
        </Banner>
      )}
      {formError && <Banner tone="bad">{formError}</Banner>}
      <form
        className="auth-form"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input
          ref={emailRef}
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setErrors((x) => ({ ...x, email: undefined }));
          }}
          error={errors.email}
          required
        />
        <PasswordInput
          label="Password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setErrors((x) => ({ ...x, password: undefined }));
          }}
          error={errors.password}
          required
        />
        <Button type="submit" variant="primary" block loading={pending} loadingLabel="Signing in…" disabled={locked}>
          Continue
        </Button>
      </form>
    </StaffCard>
  );
}
