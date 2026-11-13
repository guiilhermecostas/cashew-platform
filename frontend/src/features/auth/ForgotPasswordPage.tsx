import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { emailSchema } from '@cashew/shared';
import { AuthCard } from '../../layouts/AuthLayout';
import { Banner, Button, Input } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useDocumentTitle, useSubmit } from '../../lib/hooks';
import { forgotPassword } from './api';

export function ForgotPasswordPage() {
  useDocumentTitle('Reset your password');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    const p = emailSchema.safeParse(email);
    if (!p.success) {
      setError(email.trim() ? 'Enter a valid email address' : 'Enter your email address');
      return;
    }
    setError(undefined);
    try {
      await forgotPassword(p.data);
      setSent(p.data); // identical confirmation whether or not the account exists
    } catch (e) {
      setFormError(isApiError(e) ? e.message : 'Something went wrong. Please try again.');
    }
  });

  if (sent) {
    return (
      <AuthCard
        icon="mail"
        title="Check your email"
        subtitle={
          <>
            If an account exists for <b>{sent}</b>, we sent a link to reset your password. It expires soon, so use it right away.
          </>
        }
        footer={<Link to="/login">← Back to sign in</Link>}
      >
        <p className="muted small">
          Nothing in your inbox? Check spam, or{' '}
          <button type="button" className="link-btn" onClick={() => setSent(null)}>
            try a different address
          </button>
          .
        </p>
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title="Forgot your password?"
      subtitle="Enter your email and we will send you a link to choose a new one."
      footer={<Link to="/login">← Back to sign in</Link>}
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
          label="Email"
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
        <Button type="submit" variant="primary" size="lg" block loading={pending} loadingLabel="Sending…">
          Send reset link
        </Button>
      </form>
    </AuthCard>
  );
}
