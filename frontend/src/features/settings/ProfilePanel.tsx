import { useState, type FormEvent } from 'react';
import { LEGAL_PATHS, UpdateProfileRequestSchema } from '@cashew/shared';
import { Link } from 'react-router-dom';
import { MarketingPreferenceCard } from './MarketingPreferenceCard';
import { SalesNotificationCard } from '../push/SalesNotificationCard';
import { merchantPushApi } from '../push/pushClient';
import { Badge, Banner, Button, Card, CardBody, CardHeader, Input, useToast } from '../../components/ui';
import { PhoneInput } from '../../components/ui/PhoneInput';
import { isApiError } from '../../lib/api';
import { useCountdown, useSubmit } from '../../lib/hooks';
import { useAccess } from '../../lib/access';
import { useAuthedSession } from '../../lib/session';
import { validate } from '../auth/useZodForm';
import { resendVerificationEmail, updateProfile } from './api';
import './settings.css';
import { t } from '../../i18n';

export function ProfilePanel() {
  const { user, refresh } = useAuthedSession();
  const { can } = useAccess();
  const { toast } = useToast();
  const [v, setV] = useState({ firstName: user.firstName, lastName: user.lastName, phone: user.phone });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const cooldown = useCountdown(0);
  const [resendMsg, setResendMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = v.firstName !== user.firstName || v.lastName !== user.lastName || v.phone !== user.phone;
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => {
    setV((s) => ({ ...s, [k]: e.target.value }));
    setErrors((x) => ({ ...x, [k]: '' }));
  };

  const [save, saving] = useSubmit(async () => {
    setFormError(null);
    const parsed = validate(UpdateProfileRequestSchema, v);
    if (parsed.errors) {
      setErrors(parsed.errors);
      return;
    }
    setErrors({});
    try {
      const { user: u } = await updateProfile(parsed.data);
      await refresh();
      setV({ firstName: u.firstName, lastName: u.lastName, phone: u.phone });
      toast({ title: t('Profile saved'), tone: 'good' });
    } catch (e) {
      if (isApiError(e) && e.fields) setErrors(e.fields);
      setFormError(isApiError(e) ? e.message : t('Something went wrong. Please try again.'));
    }
  });

  const [resend, resending] = useSubmit(async () => {
    setResendMsg(null);
    try {
      await resendVerificationEmail();
      cooldown.start(60);
      setResendMsg({ ok: true, text: t('Verification email sent to {email}.', { email: user.email }) });
    } catch (e) {
      if (isApiError(e) && e.code === 'rate_limited') cooldown.start(e.retryAfter ?? 60);
      setResendMsg({ ok: false, text: isApiError(e) ? e.message : t('Could not send the email.') });
    }
  });

  return (
    <div className="settings">
      <Card>
        <CardHeader title={t('Profile')} subtitle={t('How we address you and reach you.')} />
        <CardBody>
          <form
            className="stack"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void save();
            }}
            noValidate
          >
            {formError && <Banner tone="bad">{formError}</Banner>}
            <div className="grid cols-2" style={{ gap: 12 }}>
              <Input
                label={t('First name')}
                name="firstName"
                autoComplete="given-name"
                value={v.firstName}
                onChange={set('firstName')}
                error={errors.firstName || undefined}
                required
              />
              <Input
                label={t('Last name')}
                name="lastName"
                autoComplete="family-name"
                value={v.lastName}
                onChange={set('lastName')}
                error={errors.lastName || undefined}
                required
              />
            </div>
            <PhoneInput
              label={t('Phone')}
              name="phone"
              value={v.phone}
              onChange={(phone) => {
                setV((x) => ({ ...x, phone }));
                if (errors.phone) setErrors((x) => ({ ...x, phone: '' }));
              }}
              error={errors.phone || undefined}
              required
            />
            <div>
              <Button type="submit" variant="primary" loading={saving} loadingLabel={t('Saving…')} disabled={!dirty}>
                {t('Save changes')}
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t('Email')} subtitle={t('Used to sign in and for security notices.')} />
        <CardBody>
          <div className="stack stack-2">
            <div className="email-line">
              <Input
                label={t('Email address')}
                hideLabel
                readOnly
                value={user.email}
                aria-readonly="true"
                name="email"
                autoComplete="email"
              />
              {user.emailVerified ? (
                <Badge tone="good" dot>
                  {t('Verified')}
                </Badge>
              ) : (
                <Badge tone="warn" dot>
                  {t('Not verified')}
                </Badge>
              )}
            </div>
            {!user.emailVerified && (
              <div className="stack stack-2">
                <p className="muted small" style={{ margin: 0 }}>
                  {t('Verify your email to submit identity verification and recover your account.')}
                </p>
                <div>
                  <Button size="sm" onClick={() => void resend()} loading={resending} disabled={cooldown.left > 0}>
                    {cooldown.left > 0 ? t('Resend in {n}s', { n: cooldown.left }) : t('Resend verification email')}
                  </Button>
                </div>
              </div>
            )}
            <div aria-live="polite">{resendMsg && <span className={resendMsg.ok ? 'check-ok' : 'field-error'}>{resendMsg.text}</span>}</div>
            <p className="muted small" style={{ margin: 0 }}>
              {t('To change your email address, contact support.')}
            </p>
          </div>
        </CardBody>
      </Card>

      <MarketingPreferenceCard />

      {can('payments:read') && <SalesNotificationCard api={merchantPushApi} scope="own" />}

      <Card>
        <CardHeader title={t('Legal')} subtitle={t('The agreements that apply to your account.')} />
        <CardBody>
          <div className="row wrap" style={{ gap: 16 }}>
            <Link to={LEGAL_PATHS.terms} target="_blank" rel="noopener noreferrer">
              {t('Terms of Service')}
            </Link>
            <Link to={LEGAL_PATHS.privacy} target="_blank" rel="noopener noreferrer">
              {t('Privacy Policy')}
            </Link>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
