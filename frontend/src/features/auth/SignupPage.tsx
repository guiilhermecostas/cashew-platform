import { useCallback, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { LEGAL_PATHS, SignupRequestSchema, type SignupStartResponse } from '@cashew/shared';
import { AuthCard } from '../../layouts/AuthLayout';
import { Banner, Button, Checkbox, Input, PasswordInput } from '../../components/ui';
import { PhoneInput } from '../../components/ui/PhoneInput';
import { isApiError } from '../../lib/api';
import { useDocumentTitle, useSubmit } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { passwordFeedback } from './password';
import { PasswordStrength } from './PasswordStrength';
import { GENERIC_ERROR, codeStepMessage } from './signupErrors';
import { VerifyCodeDialog } from './VerifyCodeDialog';
import { validate } from './useZodForm';
import { rich, t } from '../../i18n';

type Errors = Partial<Record<'firstName' | 'lastName' | 'email' | 'phone' | 'password' | 'acceptTerms', string>>;

export function SignupPage() {
  useDocumentTitle(t('Create your account'));
  const { startSignup } = useSession();
  const [v, setV] = useState({ firstName: '', lastName: '', email: '', phone: '', password: '' });
  const [terms, setTerms] = useState(false);
  const [marketing, setMarketing] = useState(false); // never pre-ticked: consent has to be an action
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  // The pending registration (its id) lives in memory only: never in storage, the URL or logs.
  const [registration, setRegistration] = useState<SignupStartResponse | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => {
    setV((s) => ({ ...s, [k]: e.target.value }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined }));
  };

  const [submit, pending] = useSubmit(async () => {
    setFormError(null);
    setExpired(false);
    const local: Errors = {};
    const parsed = validate(SignupRequestSchema, { ...v, acceptTerms: terms, marketingOptIn: marketing });
    if (parsed.errors) Object.assign(local, parsed.errors);
    if (local.email) local.email = v.email.trim() ? t('Enter a valid email address') : t('Enter your email address');
    const fb = passwordFeedback(v.password, v);
    if (!local.password && fb.problem) local.password = fb.problem;
    if (Object.keys(local).length || !parsed.data) {
      setErrors(local);
      return;
    }
    setErrors({});
    try {
      setRegistration(await startSignup(parsed.data)); // opens the "Verify your email" dialog
    } catch (err) {
      if (!isApiError(err)) {
        setFormError(t(GENERIC_ERROR));
        return;
      }
      if (err.fields && Object.keys(err.fields).length) {
        setErrors(err.fields as Errors);
        if (err.code !== 'validation_error' && err.code !== 'email_taken' && err.code !== 'weak_password') setFormError(err.message);
      } else setFormError(codeStepMessage(err));
    }
  });

  const closeDialog = useCallback(() => setRegistration(null), []);
  const onExpired = useCallback(() => {
    setRegistration(null);
    setExpired(true);
  }, []);
  const changeEmail = useCallback(() => {
    setRegistration(null);
    setTimeout(() => emailRef.current?.focus(), 0); // after the dialog has handed focus back
  }, []);

  return (
    <AuthCard
      title={t('Create your account')}
      subtitle={t('Start in test mode in minutes. No card needed.')}
      footer={<span>{rich('Already have an account? <link>Sign in</link>', { link: (c) => <Link to="/login">{c}</Link> })}</span>}
    >
      {expired && (
        <Banner tone="warn" role="alert" onDismiss={() => setExpired(false)}>
          {t('Your verification expired. Please submit the form again.')}
        </Banner>
      )}
      {formError && <Banner tone="bad">{formError}</Banner>}
      <form
        className="auth-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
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
        <Input
          ref={emailRef}
          label={t('Work email')}
          type="email"
          name="email"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          value={v.email}
          onChange={set('email')}
          error={errors.email}
          placeholder="you@company.com"
          required
        />
        <PhoneInput
          label={t('Phone')}
          name="phone"
          value={v.phone}
          onChange={(phone) => {
            setV((s) => ({ ...s, phone }));
            if (errors.phone) setErrors((x) => ({ ...x, phone: undefined }));
          }}
          error={errors.phone}
          required
        />
        <div className="stack stack-2">
          <PasswordInput
            label={t('Password')}
            name="password"
            autoComplete="new-password"
            value={v.password}
            onChange={set('password')}
            error={errors.password}
            required
          />
          <PasswordStrength password={v.password} email={v.email} firstName={v.firstName} lastName={v.lastName} />
        </div>
        <Checkbox
          name="acceptTerms"
          checked={terms}
          onChange={(e) => {
            setTerms(e.target.checked);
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
        <Checkbox
          name="marketingOptIn"
          checked={marketing}
          onChange={(e) => setMarketing(e.target.checked)}
          label={t('Send me product updates and offers (optional)')}
        />
        <Button type="submit" variant="primary" size="lg" block loading={pending} loadingLabel={t('Creating your account…')}>
          {t('Create account')}
        </Button>
      </form>
      {registration && (
        <VerifyCodeDialog
          registration={registration}
          onClose={closeDialog}
          onExpired={onExpired}
          onChangeEmail={changeEmail}
          onResent={setRegistration}
        />
      )}
    </AuthCard>
  );
}
