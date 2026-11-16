import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthCard } from '../../layouts/AuthLayout';
import { Button, LinkButton, Spinner } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useDocumentTitle } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { verifyEmail } from './api';
import { tokenFromLocation } from './urlToken';
import { rich, t } from '../../i18n';

type State = { kind: 'working' } | { kind: 'ok' } | { kind: 'fail'; message: string };

/** /verify-email#token=… (or the older ?token=…) — posts the token exactly once, then strips it from the URL. */
export function VerifyEmailPage() {
  useDocumentTitle(t('Verify your email'));
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const { status, refresh } = useSession();
  const [state, setState] = useState<State>({ kind: 'working' });
  const token = useRef(tokenFromLocation(hash, params));
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // StrictMode / re-render safe: the token is single-use
    started.current = true;
    const tok = token.current;
    token.current = null;
    navigate('/verify-email', { replace: true }); // remove the secret from the address bar immediately
    if (!tok) {
      setState({ kind: 'fail', message: t('This verification link is incomplete. Open the link from your email again.') });
      return;
    }
    verifyEmail(tok)
      .then(async () => {
        setState({ kind: 'ok' });
        await refresh();
      })
      .catch((e) => setState({ kind: 'fail', message: isApiError(e) ? e.message : t('Something went wrong. Please try again.') }));
  }, [navigate, refresh]);

  if (state.kind === 'working') {
    return (
      <AuthCard icon="mail" title={t('Verifying your email…')} subtitle={t('One moment.')}>
        <div style={{ color: 'var(--brand)' }}>
          <Spinner size="lg" label={t('Verifying')} />
        </div>
      </AuthCard>
    );
  }
  if (state.kind === 'ok') {
    return (
      <AuthCard icon="success" title={t('Email verified')} subtitle={t('Thanks — your email address is confirmed.')}>
        <LinkButton to={status === 'authenticated' ? '/home' : '/login'} variant="primary" size="lg" block>
          {status === 'authenticated' ? t('Go to dashboard') : t('Continue to sign in')}
        </LinkButton>
      </AuthCard>
    );
  }
  return (
    <AuthCard
      icon="mail"
      title={t('We could not verify your email')}
      subtitle={state.message}
      footer={<span>{rich('Already verified? <link>Sign in</link>', { link: (c) => <Link to="/login">{c}</Link> })}</span>}
    >
      <div className="stack stack-3">
        <p className="muted">{t('Sign in and use “Resend email” in the banner at the top of your dashboard to get a fresh link.')}</p>
        <Button onClick={() => navigate(status === 'authenticated' ? '/home' : '/login')} variant="primary" size="lg" block>
          {status === 'authenticated' ? t('Go to dashboard') : t('Go to sign in')}
        </Button>
      </div>
    </AuthCard>
  );
}
