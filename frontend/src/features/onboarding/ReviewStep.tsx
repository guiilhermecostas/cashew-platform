import { useState } from 'react';
import { type KycStateDto } from '@cashew/shared';
import { Banner, Button, Checkbox, Card } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { countryName } from '../../lib/countries';
import { useCountdown, useSubmit } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { resendVerificationEmail, submitKyc } from './api';
import { formatBytes, formatDateOnly } from './files';
import { sharedText } from './sharedTexts';
import { StepShell } from './StepShell';
import { allStepsDone, businessTypeLabel, type WizardStepId } from './steps';
import { rich, t } from '../../i18n';

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="summary-row">
    <dt>{k}</dt>
    <dd>{v || '—'}</dd>
  </div>
);

function Section({
  title,
  step,
  onEdit,
  children,
}: {
  title: string;
  step: WizardStepId;
  onEdit: (s: WizardStepId) => void;
  children: React.ReactNode;
}) {
  return (
    <section className="review-section" aria-label={title}>
      <div className="review-head">
        <h3>{title}</h3>
        <Button size="sm" variant="ghost" onClick={() => onEdit(step)} aria-label={t('Edit {section}', { section: title.toLowerCase() })}>
          {t('Edit')}
        </Button>
      </div>
      {children}
    </section>
  );
}

export function ReviewStep({
  kyc,
  onSaved,
  onBack,
  onEdit,
}: {
  kyc: KycStateDto;
  onSaved: (k: KycStateDto) => void;
  onBack: () => void;
  onEdit: (s: WizardStepId) => void;
}) {
  const { user, refresh } = useSession();
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [resent, setResent] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const cooldown = useCountdown(0);
  const d = kyc.details ?? {};
  const company = kyc.businessType === 'company';
  const ready = allStepsDone(kyc.steps);
  const rejected = kyc.status === 'rejected';

  const [submit, pending] = useSubmit(async () => {
    setError(null);
    try {
      onSaved(await submitKyc());
      await refresh();
    } catch (e) {
      setError(
        isApiError(e) ? { code: e.code, message: e.message } : { code: 'unknown', message: t('Something went wrong. Please try again.') },
      );
    }
  });

  const [resend, resending] = useSubmit(async () => {
    setResendError(null);
    try {
      await resendVerificationEmail();
      setResent(true);
      cooldown.start(60);
    } catch (e) {
      if (isApiError(e) && e.code === 'rate_limited') {
        cooldown.start(e.retryAfter ?? 60);
        setResendError(t('Too many requests. Please wait a moment before trying again.'));
      } else setResendError(isApiError(e) ? e.message : t('Could not send the email.'));
    }
  });

  const needsEmail = !user?.emailVerified || error?.code === 'email_not_verified';

  return (
    <StepShell
      title={rejected ? t('Review and resubmit') : t('Review and submit')}
      description={t('Check everything below. You can change any section before you send it for review.')}
    >
      {rejected && kyc.rejectionReason && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="bad" title={t('Your last submission was not approved')}>
            {kyc.rejectionReason}
          </Banner>
        </div>
      )}
      <Card className="stack">
        <div style={{ padding: 20 }}>
          <Section title={t('Business')} step="business" onEdit={onEdit}>
            <dl className="summary">
              <Row k={t('Type')} v={businessTypeLabel(kyc.businessType)} />
              <Row k={t('Country')} v={kyc.country ? countryName(kyc.country) : ''} />
            </dl>
          </Section>
          <Section title={t('Legal details')} step="details" onEdit={onEdit}>
            <dl className="summary">
              {company ? (
                <>
                  <Row k={t('Company')} v={d.legalName} />
                  <Row k={t('Registration no.')} v={kyc.steps.details ? t('Provided (hidden)') : ''} />
                  <Row k={t('Website')} v={d.website} />
                  <Row
                    k={t('Representative')}
                    v={
                      [d.representativeFirstName, d.representativeLastName].filter(Boolean).join(' ') +
                      (d.representativeTitle ? `, ${d.representativeTitle}` : '')
                    }
                  />
                  <Row k={t('Date of birth')} v={d.representativeDateOfBirth ? formatDateOnly(d.representativeDateOfBirth) : ''} />
                </>
              ) : (
                <>
                  <Row k={t('Name')} v={[d.legalFirstName, d.legalLastName].filter(Boolean).join(' ')} />
                  <Row k={t('Date of birth')} v={d.dateOfBirth ? formatDateOnly(d.dateOfBirth) : ''} />
                </>
              )}
              <Row
                k={t('Address')}
                v={[d.addressLine1, d.addressLine2, [d.postalCode, d.city].filter(Boolean).join(' '), d.state].filter(Boolean).join(', ')}
              />
            </dl>
          </Section>
          <Section title={t('Documents')} step="documents" onEdit={onEdit}>
            <dl className="summary">
              {kyc.documentRequirements.map((r) => {
                const files = kyc.documents.filter((x) => x.type === r.slot && x.counts);
                const chosen = r.accepted.find((k) => k.kind === r.chosenKind)?.label;
                const kind = chosen ? sharedText(chosen) : undefined;
                return (
                  <Row
                    key={r.slot}
                    k={sharedText(r.label)}
                    v={
                      r.satisfied
                        ? [kind, files.map((x) => `${x.originalName} (${formatBytes(x.sizeBytes)})`).join(', ')].filter(Boolean).join(': ')
                        : t('Missing')
                    }
                  />
                );
              })}
            </dl>
          </Section>
          <Section title={t('Payout wallets')} step="payout" onEdit={onEdit}>
            <dl className="summary">
              {kyc.payoutAccounts.length === 0 ? (
                <Row k={t('Wallet')} v={t('Missing')} />
              ) : (
                kyc.payoutAccounts.map((w) => <Row key={w.id} k={w.name} v={w.label} />)
              )}
            </dl>
          </Section>
        </div>
      </Card>

      <div className="stack" style={{ marginTop: 20 }}>
        {!ready && (
          <Banner tone="warn" title={t('Finish every section first')}>
            {t('Some sections above are incomplete. Use “Edit” to complete them.')}
          </Banner>
        )}
        {needsEmail && (
          <Banner
            tone={error?.code === 'email_not_verified' ? 'bad' : 'warn'}
            title={t('Verify your email to submit')}
            actions={
              <Button size="sm" onClick={() => void resend()} loading={resending} disabled={cooldown.left > 0}>
                {cooldown.left > 0 ? t('Resend in {seconds}s', { seconds: cooldown.left }) : t('Resend email')}
              </Button>
            }
          >
            {rich(
              'We sent a verification link to <b>{email}</b>. Open it, then come back and submit.',
              { b: (x) => <b>{x}</b> },
              { email: user?.email ?? '' },
            )}
            {resent && <span role="status"> {t('A new email is on its way.')}</span>}
            {resendError && <span role="alert"> {resendError}</span>}
          </Banner>
        )}
        {error && error.code !== 'email_not_verified' && <Banner tone="bad">{error.message}</Banner>}
        <Checkbox
          label={t('I confirm that the information I provided is accurate and complete.')}
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
      </div>
      <div className="step-actions">
        <Button onClick={onBack}>{t('Back')}</Button>
        <Button
          variant="primary"
          disabled={!ready || !confirmed}
          loading={pending}
          loadingLabel={t('Submitting…')}
          onClick={() => void submit()}
        >
          {rejected ? t('Resubmit for review') : t('Submit for review')}
        </Button>
      </div>
    </StepShell>
  );
}
