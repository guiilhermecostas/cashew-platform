import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { emailSchema } from '@cashew/shared';
import { AuthCard } from '../../layouts/AuthLayout';
import { Banner, Button, Input, PasswordInput } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { mmss } from '../../lib/format';
import { useCountdown, useDocumentTitle, useSubmit } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { MfaStep } from './MfaStep';

interface Challenge {
  id: string;
  expiresAt: string;
}

export function LoginPage() {
  useDocumentTitle('Sign in');
  const { login, expired } = useSession();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const lock = useCountdown(0);
  const emailRef = useRef<HTMLInputElement>(null);
  const loggedOut = (location.state as { loggedOut?: boolean } | null)?.loggedOut;

  useEffect(() => {
    emailRef.current?.focus();
  }, []);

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
      if (res.status === 'mfa_required') {
        setChallenge({ id: res.challengeId, expiresAt: res.expiresAt });
        setPassword('');
      }
    } catch (err) {
      if (isApiError(err) && err.code === 'account_locked') {
        lock.start(err.retryAfter ?? 60);
        setFormError(null);
        return;
      }
      setFormError(isApiError(err) ? err.message : 'Something went wrong. Please try again.');
    }
  });

  if (challenge) {
    return (
      <MfaStep
        challenge={challenge}
        onBack={(msg) => {
          setChallenge(null);
          setFormError(msg ?? null);
        }}
      />
    );
  }

  const onSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    void submit();
  };
  const locked = lock.left > 0;

  return (
    <AuthCard
      title="Sign in to Cash.ew"
      subtitle="Welcome back. Enter your details to continue."
      footer={
        <span>
          New to Cash.ew? <Link to="/signup">Create an account</Link>
        </span>
      }
    >
      {expired && (
        <Banner tone="info" title="You were signed out">
          For your security your session ended. Sign in again to continue.
        </Banner>
      )}
      {loggedOut && !expired && (
        <Banner tone="good" title="Signed out">
          See you soon.
        </Banner>
      )}
      {locked && (
        <Banner tone="warn" title="Too many failed attempts">
          Sign-in is paused for this account. Try again in <b className="num">{mmss(lock.left)}</b>.
        </Banner>
      )}
      {formError && <Banner tone="bad">{formError}</Banner>}
      <form className="auth-form" onSubmit={onSubmit} noValidate>
        <Input
          ref={emailRef}
          label="Email"
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
          placeholder="you@company.com"
          required
        />
        <PasswordInput
          label="Password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          required
        />
        <div className="auth-row">
          <span />
          <Link to="/forgot-password">Forgot password?</Link>
        </div>
        <Button type="submit" variant="primary" size="lg" block loading={pending} loadingLabel="Signing in…" disabled={locked}>
          Sign in
        </Button>
      </form>
    </AuthCard>
  );
}
