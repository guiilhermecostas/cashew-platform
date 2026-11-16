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
import { rich, t } from '../../i18n';

interface Challenge {
  id: string;
  expiresAt: string;
}

export function LoginPage() {
  useDocumentTitle(t('Sign in'));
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
    if (!e.success) next.email = email.trim() ? t('Enter a valid email address') : t('Enter your email address');
    if (!password) next.password = t('Enter your password');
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
      setFormError(isApiError(err) ? err.message : t('Something went wrong. Please try again.'));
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
      title={t('Sign in to Cash.ew')}
      subtitle={t('Welcome back. Enter your details to continue.')}
      footer={<span>{rich('New to Cash.ew? <link>Create an account</link>', { link: (c) => <Link to="/signup">{c}</Link> })}</span>}
    >
      {expired && (
        <Banner tone="info" title={t('You were signed out')}>
          {t('For your security your session ended. Sign in again to continue.')}
        </Banner>
      )}
      {loggedOut && !expired && (
        <Banner tone="good" title={t('Signed out')}>
          {t('See you soon.')}
        </Banner>
      )}
      {locked && (
        <Banner tone="warn" title={t('Too many failed attempts')}>
          {rich(
            'Sign-in is paused for this account. Try again in <b>{time}</b>.',
            { b: (c) => <b className="num">{c}</b> },
            { time: mmss(lock.left) },
          )}
        </Banner>
      )}
      {formError && <Banner tone="bad">{formError}</Banner>}
      <form className="auth-form" onSubmit={onSubmit} noValidate>
        <Input
          ref={emailRef}
          label={t('Email')}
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
          label={t('Password')}
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          required
        />
        <div className="auth-row">
          <span />
          <Link to="/forgot-password">{t('Forgot password?')}</Link>
        </div>
        <Button type="submit" variant="primary" size="lg" block loading={pending} loadingLabel={t('Signing in…')} disabled={locked}>
          {t('Sign in')}
        </Button>
      </form>
    </AuthCard>
  );
}
