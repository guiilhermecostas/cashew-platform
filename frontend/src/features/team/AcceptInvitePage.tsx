import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { InviteTokenSchema, LEGAL_PATHS, TeamInviteAcceptRequestSchema, type TeamInviteStartResponse } from '@cashew/shared';
import { AuthCard } from '../../layouts/AuthLayout';
import { Banner, Button, Checkbox, CopyButton, Input, LinkButton, PageSpinner, PasswordInput } from '../../components/ui';
import { PhoneInput } from '../../components/ui/PhoneInput';
import { isApiError } from '../../lib/api';
import { useDocumentTitle, useSubmit } from '../../lib/hooks';
import { passwordFeedback } from '../auth/password';
import { PasswordStrength } from '../auth/PasswordStrength';
import { tokenFromLocation } from '../auth/urlToken';
import { validate } from '../auth/useZodForm';
import { groupSecret } from '../settings/EnableMfaDialog';
import { acceptTeamInvite, startTeamInvite } from './api';
import { accessSummary } from './PermissionPicker';
import './team.css';
import { msg, rich, t } from '../../i18n';
import { accessLabel } from './sharedTexts';

type Phase = 'loading' | 'invalid' | 'details' | 'authenticator' | 'done';
const STEPS: Array<[Phase, string]> = [
  ['details', msg('1. Your details')],
  ['authenticator', msg('2. Authenticator')],
  ['done', msg('3. Done')],
];
type Field = 'firstName' | 'lastName' | 'phone' | 'password' | 'acceptTerms' | 'code';
type Errors = Partial<Record<Field, string>>;

/** The same plain answer for every link that cannot be used (wrong, used, revoked, expired): the page never says which. */
function InvalidLink() {
  return (
    <AuthCard
      title={t('This invitation link cannot be used')}
      subtitle={t('It may have expired, been replaced by a newer one, been cancelled, or already been used.')}
      footer={<LinkButton to="/login">{t('Go to sign in')}</LinkButton>}
    >
      <p className="muted small">{t('Ask the person who invited you to send a new invitation.')}</p>
    </AuthCard>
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

/**
 * /invite#token=…  Choose a name and password, accept the terms, set up the authenticator and enter its first code: the account membership exists only
 * after all of it. The token is read from the URL fragment into memory and removed from the address bar at once (it never reaches a server log or a
 * Referer). Nothing is kept: no browser storage, and the password, key and code are dropped when the person has joined. Nobody is signed in by it.
 */
export default function AcceptInvitePage() {
  useDocumentTitle(t('Join an account'));
  const { hash, search } = useLocation();
  const navigate = useNavigate();
  const [initial] = useState(() => tokenFromLocation(hash, new URLSearchParams()));
  const token = useRef<string | null>(initial && InviteTokenSchema.safeParse(initial).success ? initial : null);
  const [phase, setPhase] = useState<Phase>(token.current ? 'loading' : 'invalid');
  const [info, setInfo] = useState<TeamInviteStartResponse | null>(null);
  const [v, setV] = useState({ firstName: '', lastName: '', phone: '', password: '' });
  const [terms, setTerms] = useState(false);
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Never leave the secret in the address bar, in the history or in a copied URL (a `?token=` is not accepted for invitations at all).
    if (hash || search) navigate('/invite', { replace: true });
  }, [hash, search, navigate]);

  useEffect(() => {
    if (started.current || !token.current) return;
    started.current = true;
    startTeamInvite(token.current).then(
      (r) => {
        setInfo(r);
        setPhase('details');
      },
      () => setPhase('invalid'), // every failure looks the same to the invitee
    );
  }, []);

  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => {
    setV((s) => ({ ...s, [k]: e.target.value }));
    setErrors((x) => ({ ...x, [k]: undefined }));
  };

  const toAuthenticator = (e: FormEvent) => {
    e.preventDefault();
    const parsed = validate(
      TeamInviteAcceptRequestSchema.pick({ firstName: true, lastName: true, phone: true, password: true, acceptTerms: true }),
      {
        ...v,
        acceptTerms: terms,
      },
    );
    const next: Errors = { ...(parsed.errors as Errors | undefined) };
    const fb = passwordFeedback(v.password, { email: info?.email ?? '', firstName: v.firstName, lastName: v.lastName });
    if (!next.password && fb.problem) next.password = fb.problem;
    setErrors(next);
    if (Object.keys(next).length) return;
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
    const parsed = validate(TeamInviteAcceptRequestSchema, { token: token.current ?? '', ...v, acceptTerms: terms, code: value });
    if (!token.current || !parsed.data) {
      setErrors((parsed.errors as Errors | undefined) ?? {});
      setPhase('details');
      return;
    }
    try {
      await acceptTeamInvite(parsed.data);
      token.current = null;
      setV({ firstName: '', lastName: '', phone: '', password: '' });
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
      else if (err.fields && Object.keys(err.fields).length) {
        setErrors(err.fields as Errors);
        setPhase('details');
      } else setFailure(err.message);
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
      <AuthCard
        title={t('You have joined the account')}
        subtitle={t('Sign in with your e-mail, your password and a code from your authenticator app.')}
        footer={
          <LinkButton to="/login" variant="primary">
            {t('Sign in')}
          </LinkButton>
        }
      >
        <Steps phase={phase} />
        <Banner tone="good" title={t('You are in')}>
          {t('The people who manage the account were told. Everything you do is recorded under your own name.')}
        </Banner>
      </AuthCard>
    );

  const e = info!;
  return (
    <AuthCard
      title={t('Join the account')}
      subtitle={rich(
        '<b>{invitedBy}</b> invited <b>{email}</b>. Role: <b>{label}</b>. You will be able to: {summary}',
        { b: (c) => <b>{c}</b> },
        { invitedBy: e.invitedBy, email: e.email, label: accessLabel(e.label), summary: accessSummary(e.permissions) },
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
          <div className="grid cols-2" style={{ gap: 12 }}>
            <Input
              label={t('First name')}
              name="firstName"
              autoComplete="given-name"
              value={v.firstName}
              onChange={set('firstName')}
              error={errors.firstName}
              required
            />
            <Input
              label={t('Last name')}
              name="lastName"
              autoComplete="family-name"
              value={v.lastName}
              onChange={set('lastName')}
              error={errors.lastName}
              required
            />
          </div>
          <PhoneInput
            label={t('Phone')}
            name="phone"
            value={v.phone}
            onChange={(phone) => {
              setV((s) => ({ ...s, phone }));
              setErrors((x) => ({ ...x, phone: undefined }));
            }}
            error={errors.phone}
            required
          />
          <div className="stack stack-2">
            <PasswordInput
              label={t('Password')}
              name="new-password"
              autoComplete="new-password"
              value={v.password}
              onChange={set('password')}
              error={errors.password}
              required
            />
            <PasswordStrength password={v.password} email={e.email} firstName={v.firstName} lastName={v.lastName} />
          </div>
          <Checkbox
            name="acceptTerms"
            checked={terms}
            onChange={(ev) => {
              setTerms(ev.target.checked);
              setErrors((x) => ({ ...x, acceptTerms: undefined }));
            }}
            error={errors.acceptTerms}
            label={rich('I agree to the <terms>Terms of Service</terms> and <privacy>Privacy Policy</privacy>.', {
              terms: (c) => (
                <a href={LEGAL_PATHS.terms} target="_blank" rel="noopener noreferrer">
                  {c}
                </a>
              ),
              privacy: (c) => (
                <a href={LEGAL_PATHS.privacy} target="_blank" rel="noopener noreferrer">
                  {c}
                </a>
              ),
            })}
          />
          <Button type="submit" variant="primary" size="lg" block>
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
              'Scan the QR code with an authenticator app such as 1Password, Authy or Google Authenticator, then enter the 6-digit code it shows. You will need the app every time you sign in.',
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
            onChange={(x) => (setCode(x.target.value.replace(/[^\d\s]/g, '')), setErrors((s) => ({ ...s, code: undefined })))}
            error={errors.code}
            required
          />
          <Button type="submit" variant="primary" size="lg" block loading={pending} loadingLabel={t('Joining the account…')}>
            {t('Join the account')}
          </Button>
          <button type="button" className="link-btn" onClick={() => setPhase('details')} disabled={pending}>
            {t('← Back')}
          </button>
        </form>
      )}
    </AuthCard>
  );
}
