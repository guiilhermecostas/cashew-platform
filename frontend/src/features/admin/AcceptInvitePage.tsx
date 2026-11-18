import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { InviteTokenSchema, nameSchema, passwordSchema, type InviteStartResponse } from '@cashew/shared';
import { Banner, Button, CopyButton, Input, LinkButton, PageSpinner, PasswordInput } from '../../components/ui';
import { msg, rich, t, tServer } from '../../i18n';
import { isApiError } from '../../lib/api';
import { useSubmit } from '../../lib/hooks';
import { PasswordStrength } from '../auth/PasswordStrength';
import { passwordFeedback } from '../auth/password';
import { groupSecret } from '../settings/EnableMfaDialog';
import { tokenFromLocation } from '../auth/urlToken';
import { StaffCard } from './AuthShell';
import { ADMIN_LOGIN } from './guards';
import { useAdminTitle } from './hooks';
import { accessSummary } from './PermissionPicker';
import { acceptInvite, startInvite } from './teamApi';
import './team.css';

type Phase = 'loading' | 'invalid' | 'details' | 'authenticator' | 'done';
const STEPS: Array<[Phase, string]> = [
  ['details', msg('1. Your details')],
  ['authenticator', msg('2. Authenticator')],
  ['done', msg('3. Done')],
];

/** The same plain answer for every link that cannot be used (wrong, used, revoked, expired): the page never says which. */
function InvalidLink() {
  return (
    <StaffCard
      title={t('This invitation link cannot be used')}
      subtitle={t('It may have expired, been replaced by a newer one, been cancelled, or already been used.')}
      footer={<LinkButton to={ADMIN_LOGIN}>{t('Go to sign in')}</LinkButton>}
    >
      <p className="muted small">{t('Ask the person who invited you to send a new invitation.')}</p>
    </StaffCard>
  );
}

/**
 * /admin/invite#token=…  Choose a name and password, set up the authenticator, enter its first code: the account exists only after all three.
 * The token is read from the URL fragment into memory and removed from the address bar at once (it never reaches a server log or a Referer).
 * Nothing is kept: no browser storage, and the password, key and code are dropped when the account is created.
 */
export function AcceptInvitePage() {
  useAdminTitle(t('Join the team'));
  const { hash, search } = useLocation();
  const navigate = useNavigate();
  const [initial] = useState(() => tokenFromLocation(hash, new URLSearchParams()));
  const token = useRef<string | null>(initial && InviteTokenSchema.safeParse(initial).success ? initial : null);
  const [phase, setPhase] = useState<Phase>(token.current ? 'loading' : 'invalid');
  const [info, setInfo] = useState<InviteStartResponse | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<{ name?: string; password?: string; code?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Never leave the secret in the address bar, in the history or in a copied URL (a `?token=` is not accepted for invitations at all).
    if (hash || search) navigate('/admin/invite', { replace: true });
  }, [hash, search, navigate]);

  useEffect(() => {
    if (started.current || !token.current) return;
    started.current = true;
    startInvite(token.current).then(
      (r) => {
        setInfo(r);
        setPhase('details');
      },
      () => setPhase('invalid'), // every failure looks the same to the invitee
    );
  }, []);

  const toAuthenticator = (e: FormEvent) => {
    e.preventDefault();
    const n = nameSchema.safeParse(name);
    const p = passwordSchema.safeParse(password);
    const fb = passwordFeedback(password, { email: info?.email ?? '', firstName: name.trim().split(' ')[0] ?? '' });
    const next: typeof errors = {};
    if (!n.success) next.name = name.trim() ? t('Enter your name') : t('Enter your full name');
    if (!p.success) next.password = tServer(p.error.issues[0]?.message ?? t('Choose a stronger password'));
    else if (fb.problem) next.password = fb.problem;
    setErrors(next);
    if (next.name || next.password) return;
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
    const n = nameSchema.safeParse(name);
    if (!token.current || !n.success) return;
    try {
      await acceptInvite({ token: token.current, name: n.data, password, code: value });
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
        setPhase('details');
      } else if (err.code === 'mfa_invalid') setErrors({ code: err.message });
      else setFailure(err.message);
    }
  });

  if (phase === 'loading')
    return (
      <div className="auth-card">
        <PageSpinner label={t('Checking your invitation…')} />
      </div>
    );
  if (phase === 'invalid') return <InvalidLink />;

  if (phase === 'done')
    return (
      <StaffCard
        title={t('Your account is ready')}
        subtitle={t('Sign in with your e-mail, your password and a code from your authenticator app.')}
        footer={
          <LinkButton to={ADMIN_LOGIN} variant="primary">
            {t('Sign in')}
          </LinkButton>
        }
      >
        <Steps phase={phase} />
        <Banner tone="good" title={t('You joined the team')}>
          {t('The people who manage the team were notified.')}
        </Banner>
      </StaffCard>
    );

  const e = info!;
  return (
    <StaffCard
      title={t('Join the team')}
      subtitle={rich(
        '<b>{inviter}</b> invited <b>{email}</b>. Access: {access}',
        { b: (c) => <b>{c}</b> },
        { inviter: e.invitedBy, email: e.email, access: accessSummary(e.permissions) },
      )}
    >
      <Steps phase={phase} />
      {failure && (
        <Banner tone="bad" title={t('We could not finish')}>
          {failure}
        </Banner>
      )}
      {phase === 'details' ? (
        <form className="auth-form" noValidate onSubmit={toAuthenticator}>
          <Input
            label={t('Full name')}
            name="name"
            autoComplete="name"
            value={name}
            onChange={(x) => (setName(x.target.value), setErrors((v) => ({ ...v, name: undefined })))}
            error={errors.name}
            required
          />
          <div>
            <PasswordInput
              label={t('Password')}
              name="new-password"
              autoComplete="new-password"
              value={password}
              onChange={(x) => (setPassword(x.target.value), setErrors((v) => ({ ...v, password: undefined })))}
              error={errors.password}
              required
            />
            <PasswordStrength password={password} email={e.email} firstName={name.trim().split(' ')[0] ?? ''} />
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
              'Scan the QR code with an authenticator app such as 1Password, Authy or Google Authenticator, then enter the 6-digit code it shows.',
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
          <Button type="submit" variant="primary" block loading={pending} loadingLabel={t('Creating your account…')}>
            {t('Create my account')}
          </Button>
          <button type="button" className="link-btn" onClick={() => setPhase('details')} disabled={pending}>
            {t('← Back')}
          </button>
        </form>
      )}
    </StaffCard>
  );
}

function Steps({ phase }: { phase: Phase }) {
  return (
    <ol className="invite-steps" aria-label={t('Progress')}>
      {STEPS.map(([id, label]) => (
        <li key={id} {...(id === phase ? { 'aria-current': 'step' as const } : {})}>
          {t(label)}
        </li>
      ))}
    </ol>
  );
}
