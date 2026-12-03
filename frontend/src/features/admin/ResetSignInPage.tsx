import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { InviteTokenSchema, passwordSchema, type ResetStartResponse } from '@cashew/shared';
import { Banner, Button, CopyButton, Input, LinkButton, PageSpinner, PasswordInput } from '../../components/ui';
import { rich, t, tServer } from '../../i18n';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { PasswordStrength } from '../auth/PasswordStrength';
import { passwordFeedback } from '../auth/password';
import { groupSecret } from '../settings/EnableMfaDialog';
import { tokenFromLocation } from '../auth/urlToken';
import { StaffCard } from './AuthShell';
import { ADMIN_LOGIN } from './guards';
import { useAdminTitle } from './hooks';
import { completeReset, startResetLink } from './teamApi';
import './team.css';

type Phase = 'loading' | 'invalid' | 'password' | 'authenticator' | 'done';

/** The same plain answer for every link that cannot be used (wrong, used, replaced, cancelled, expired): the page never says which. */
function InvalidLink() {
  return (
    <StaffCard
      title={t('This reset link cannot be used')}
      subtitle={t('It may have expired, been replaced by a newer one, been cancelled, or already been used.')}
      footer={<LinkButton to={ADMIN_LOGIN}>{t('Go to sign in')}</LinkButton>}
    >
      <p className="muted small">{t('Ask an administrator to send you a new link.')}</p>
    </StaffCard>
  );
}

/**
 * /admin/reset#token=…  Choose a new password, set up the NEW authenticator, enter its first code: nothing changes until all three are done. The token is read
 * from the URL fragment into memory and removed from the address bar at once (it never reaches a server log or a Referer). Nothing is kept: no browser
 * storage, and the password and code are dropped when the reset is completed.
 */
export function ResetSignInPage() {
  useAdminTitle(t('Set up your sign-in again'));
  const { hash, search } = useLocation();
  const navigate = useNavigate();
  const [initial] = useState(() => tokenFromLocation(hash, new URLSearchParams()));
  const token = useRef<string | null>(initial && InviteTokenSchema.safeParse(initial).success ? initial : null);
  const [phase, setPhase] = useState<Phase>(token.current ? 'loading' : 'invalid');
  const [info, setInfo] = useState<ResetStartResponse | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ password?: string; code?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Never leave the secret in the address bar, in the history or in a copied URL (a `?token=` is not accepted here at all).
    if (hash || search) navigate('/admin/reset', { replace: true });
  }, [hash, search, navigate]);

  useEffect(() => {
    if (started.current || !token.current) return;
    started.current = true;
    startResetLink(token.current).then(
      (r) => {
        setInfo(r);
        setPhase('password');
      },
      () => setPhase('invalid'), // every failure looks the same to the member
    );
  }, []);

  const toAuthenticator = (e: FormEvent) => {
    e.preventDefault();
    const p = passwordSchema.safeParse(password);
    const fb = passwordFeedback(password, { email: info?.email ?? '', firstName: info?.name.split(' ')[0] ?? '' });
    const next: typeof errors = {};
    if (!p.success) next.password = tServer(p.error.issues[0]?.message ?? t('Choose a stronger password'));
    else if (fb.problem) next.password = fb.problem;
    setErrors(next);
    if (next.password) return;
    setFailure(null);
    setPhase('authenticator');
  };

  const [finish, pending] = useSubmit(async () => {
    setFailure(null);
    const value = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(value)) {
      setErrors({ code: t('Enter the 6-digit code from your authenticator app') });
      return;
    }
    if (!token.current) return;
    try {
      await completeReset({ token: token.current, password, code: value });
      token.current = null;
      setPassword('');
      setCode('');
      setInfo(null);
      setPhase('done');
    } catch (err) {
      setCode('');
      if (!isApiError(err)) {
        setFailure(t('Something went wrong. Please try again.'));
        return;
      }
      if (err.code === 'token_invalid') setPhase('invalid');
      else if (err.code === 'weak_password' || err.fields?.password) {
        setErrors({ password: err.fields?.password ?? err.message });
        setPhase('password');
      } else if (err.code === 'mfa_invalid') setErrors({ code: err.message });
      else setFailure(err.message);
    }
  });

  if (phase === 'loading')
    return (
      <div className="auth-card">
        <PageSpinner label={t('Checking your link…')} />
      </div>
    );
  if (phase === 'invalid') return <InvalidLink />;

  if (phase === 'done')
    return (
      <StaffCard
        title={t('Your sign-in is ready')}
        subtitle={t('Sign in with your e-mail, your new password and a code from your authenticator app.')}
        footer={
          <LinkButton to={ADMIN_LOGIN} variant="primary">
            {t('Sign in')}
          </LinkButton>
        }
      >
        <Banner tone="good" title={t('Your password and authenticator were replaced')}>
          {t('The old ones no longer work. Remove the old entry from your authenticator app.')}
        </Banner>
      </StaffCard>
    );

  const e = info!;
  return (
    <StaffCard
      title={t('Set up your sign-in again')}
      subtitle={rich('Resetting the sign-in of <b>{email}</b>.', { b: (c) => <b>{c}</b> }, { email: e.email })}
    >
      {failure && (
        <Banner tone="bad" title={t('We could not finish')}>
          {failure}
        </Banner>
      )}
      {phase === 'password' ? (
        <form className="auth-form" noValidate onSubmit={toAuthenticator}>
          <div>
            <PasswordInput
              label={t('New password')}
              name="new-password"
              autoComplete="new-password"
              value={password}
              onChange={(x) => (setPassword(x.target.value), setErrors((v) => ({ ...v, password: undefined })))}
              error={errors.password}
              required
            />
            <PasswordStrength password={password} email={e.email} firstName={e.name.split(' ')[0] ?? ''} />
          </div>
          <Button type="submit" variant="primary" block>
            {t('Continue')}
          </Button>
        </form>
      ) : (
        <form
          className="auth-form"
          noValidate
          onSubmit={(ev: FormEvent) => {
            ev.preventDefault();
            void finish();
          }}
        >
          <p className="muted small">
            {t(
              'Scan the QR code with an authenticator app such as 1Password, Authy or Google Authenticator, then enter the 6-digit code it shows. This is a NEW entry: the old one will not work.',
            )}
          </p>
          <img className="invite-qr" src={e.enrolment.qr} width={200} height={200} alt={t('QR code for your authenticator app')} />
          <div className="stack stack-1">
            <span className="muted small">{t('Cannot scan? Enter this key by hand:')}</span>
            <code className="invite-secret">{groupSecret(e.enrolment.secret)}</code>
            <CopyButton value={e.enrolment.secret} label={t('Copy setup key')} />
          </div>
          <Input
            label={t('Authenticator code')}
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={7}
            className="control-code"
            value={code}
            onChange={(x) => (setCode(x.target.value.replace(/[^\d\s]/g, '')), setErrors((v) => ({ ...v, code: undefined })))}
            error={errors.code}
            required
          />
          <Button type="submit" variant="primary" block loading={pending} loadingLabel={t('Saving…')}>
            {t('Save my new sign-in')}
          </Button>
          <button type="button" className="link-btn" onClick={() => setPhase('password')} disabled={pending}>
            {t('← Back')}
          </button>
        </form>
      )}
    </StaffCard>
  );
}
