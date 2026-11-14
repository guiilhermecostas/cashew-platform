import { useState } from 'react';
import { COUNTRIES, type KycStateDto } from '@cashew/shared';
import { Banner, Button, Checkbox, Card } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { useCountdown, useSubmit } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { resendVerificationEmail, submitKyc } from './api';
import { formatBytes, formatDateOnly } from './files';
import { StepShell } from './StepShell';
import { allStepsDone, businessTypeLabel, type WizardStepId } from './steps';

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
        <Button size="sm" variant="ghost" onClick={() => onEdit(step)} aria-label={`Edit ${title.toLowerCase()}`}>
          Edit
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
        isApiError(e) ? { code: e.code, message: e.message } : { code: 'unknown', message: 'Something went wrong. Please try again.' },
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
        setResendError('Too many requests. Please wait a moment before trying again.');
      } else setResendError(isApiError(e) ? e.message : 'Could not send the email.');
    }
  });

  const needsEmail = !user?.emailVerified || error?.code === 'email_not_verified';

  return (
    <StepShell
      title={rejected ? 'Review and resubmit' : 'Review and submit'}
      description="Check everything below. You can change any section before you send it for review."
    >
      {rejected && kyc.rejectionReason && (
        <div style={{ marginBottom: 16 }}>
          <Banner tone="bad" title="Your last submission was not approved">
            {kyc.rejectionReason}
          </Banner>
        </div>
      )}
      <Card className="stack">
        <div style={{ padding: 20 }}>
          <Section title="Business" step="business" onEdit={onEdit}>
            <dl className="summary">
              <Row k="Type" v={businessTypeLabel(kyc.businessType)} />
              <Row k="Country" v={kyc.country ? COUNTRIES[kyc.country] : ''} />
            </dl>
          </Section>
          <Section title="Legal details" step="details" onEdit={onEdit}>
            <dl className="summary">
              {company ? (
                <>
                  <Row k="Company" v={d.legalName} />
                  <Row k="Registration no." v={kyc.steps.details ? 'Provided (hidden)' : ''} />
                  <Row k="Website" v={d.website} />
                  <Row
                    k="Representative"
                    v={
                      [d.representativeFirstName, d.representativeLastName].filter(Boolean).join(' ') +
                      (d.representativeTitle ? `, ${d.representativeTitle}` : '')
                    }
                  />
                  <Row k="Date of birth" v={d.representativeDateOfBirth ? formatDateOnly(d.representativeDateOfBirth) : ''} />
                </>
              ) : (
                <>
                  <Row k="Name" v={[d.legalFirstName, d.legalLastName].filter(Boolean).join(' ')} />
                  <Row k="Date of birth" v={d.dateOfBirth ? formatDateOnly(d.dateOfBirth) : ''} />
                </>
              )}
              <Row
                k="Address"
                v={[d.addressLine1, d.addressLine2, [d.postalCode, d.city].filter(Boolean).join(' '), d.state].filter(Boolean).join(', ')}
              />
            </dl>
          </Section>
          <Section title="Documents" step="documents" onEdit={onEdit}>
            <dl className="summary">
              {kyc.documentRequirements.map((r) => {
                const files = kyc.documents.filter((x) => x.type === r.slot && x.counts);
                const kind = r.accepted.find((k) => k.kind === r.chosenKind)?.label;
                return (
                  <Row
                    key={r.slot}
                    k={r.label}
                    v={
                      r.satisfied
                        ? [kind, files.map((x) => `${x.originalName} (${formatBytes(x.sizeBytes)})`).join(', ')].filter(Boolean).join(': ')
                        : 'Missing'
                    }
                  />
                );
              })}
            </dl>
          </Section>
          <Section title="Payout wallets" step="payout" onEdit={onEdit}>
            <dl className="summary">
              {kyc.payoutAccounts.length === 0 ? (
                <Row k="Wallet" v="Missing" />
              ) : (
                kyc.payoutAccounts.map((w) => <Row key={w.id} k={w.name} v={w.label} />)
              )}
            </dl>
          </Section>
        </div>
      </Card>

      <div className="stack" style={{ marginTop: 20 }}>
        {!ready && (
          <Banner tone="warn" title="Finish every section first">
            Some sections above are incomplete. Use “Edit” to complete them.
          </Banner>
        )}
        {needsEmail && (
          <Banner
            tone={error?.code === 'email_not_verified' ? 'bad' : 'warn'}
            title="Verify your email to submit"
            actions={
              <Button size="sm" onClick={() => void resend()} loading={resending} disabled={cooldown.left > 0}>
                {cooldown.left > 0 ? `Resend in ${cooldown.left}s` : 'Resend email'}
              </Button>
            }
          >
            We sent a verification link to <b>{user?.email}</b>. Open it, then come back and submit.
            {resent && <span role="status"> A new email is on its way.</span>}
            {resendError && <span role="alert"> {resendError}</span>}
          </Banner>
        )}
        {error && error.code !== 'email_not_verified' && <Banner tone="bad">{error.message}</Banner>}
        <Checkbox
          label="I confirm that the information I provided is accurate and complete."
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
      </div>
      <div className="step-actions">
        <Button onClick={onBack}>Back</Button>
        <Button
          variant="primary"
          disabled={!ready || !confirmed}
          loading={pending}
          loadingLabel="Submitting…"
          onClick={() => void submit()}
        >
          {rejected ? 'Resubmit for review' : 'Submit for review'}
        </Button>
      </div>
    </StepShell>
  );
}
