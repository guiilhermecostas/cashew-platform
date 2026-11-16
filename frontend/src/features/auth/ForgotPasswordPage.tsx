import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { emailSchema } from '@cashew/shared';
import { AuthCard } from '../../layouts/AuthLayout';
import { Banner, Button, Input } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useDocumentTitle, useSubmit } from '../../lib/hooks';
import { forgotPassword } from './api';
import { rich, t } from '../../i18n';

export function ForgotPasswordPage() {
  useDocumentTitle(t('Reset your password'));
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const p = emailSchema.safeParse(email);
    if (!p.success) {
      setError(email.trim() ? t('Enter a valid email address') : t('Enter your email address'));
      return;
    }
    setError(undefined);
    try {
      await forgotPassword(p.data);
      setSent(p.data); // identical confirmation whether or not the account exists
    } catch (e) {
      setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });

  if (sent) {
    return (
      <AuthCard
        icon="mail"
        title={t('Check your email')}
        subtitle={rich(
          'If an account exists for <b>{email}</b>, we sent a link to reset your password. It expires soon, so use it right away.',
          { b: (c) => <b>{c}</b> },
          { email: sent },
        )}
        footer={<Link to="/login">{t('← Back to sign in')}</Link>}
      >
        <p className="muted small">
          {rich('Nothing in your inbox? Check spam, or <retry>try a different address</retry>.', {
            retry: (c) => (
              <button type="button" className="link-btn" onClick={() => setSent(null)}>
                {c}
              </button>
            ),
          })}
        </p>
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title={t('Forgot your password?')}
      subtitle={t('Enter your email and we will send you a link to choose a new one.')}
      footer={<Link to="/login">{t('← Back to sign in')}</Link>}
    >
      {formError && <Banner tone="bad">{formError}</Banner>}
      <form
        className="auth-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        <Input
          label={t('Email')}
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={error}
          placeholder="you@company.com"
          required
        />
        <Button type="submit" variant="primary" size="lg" block loading={pending} loadingLabel={t('Sending…')}>
          {t('Send reset link')}
        </Button>
      </form>
    </AuthCard>
  );
}
