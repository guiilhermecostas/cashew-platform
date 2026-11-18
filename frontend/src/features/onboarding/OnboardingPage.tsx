import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { KycStateDto } from '@cashew/shared';
import { Banner, Button, PageHeader, PageSpinner, Stepper } from '../../components/ui';
import { useDocumentTitle } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { getKyc, kycKey } from './api';
import { waitsForFace } from './faceState';
import { FaceEmailDialog } from './FaceEmailDialog';
import { BusinessStep } from './BusinessStep';
import { DetailsStep } from './DetailsStep';
import { DocumentsStep } from './DocumentsStep';
import { PayoutStep } from './PayoutStep';
import { ReviewStep } from './ReviewStep';
import { ApprovedView, PendingView } from './StatusViews';
import { firstIncompleteStep, isEditableStatus, nextStep, prevStep, WIZARD_STEPS, type WizardStepId } from './steps';
import './onboarding.css';
import { t } from '../../i18n';

/** The editable wizard. `kyc` only changes through server responses; the visible step is local state (memory only — nothing is persisted in the browser). */
function Wizard({ kyc, onSaved }: { kyc: KycStateDto; onSaved: (k: KycStateDto) => void }) {
  const [step, setStep] = useState<WizardStepId>(() => firstIncompleteStep(kyc.steps));
  const [moved, setMoved] = useState(false);
  const go = (s: WizardStepId) => {
    setMoved(true);
    setStep(s);
  };
  const common = { kyc, onSaved };
  return (
    <div className="wizard">
      <Stepper steps={WIZARD_STEPS.map((s) => ({ id: s.id, label: t(s.label) }))} current={step} />
      {kyc.status === 'rejected' && step !== 'review' && (
        <Banner tone="bad" title={t('Your last submission was not approved')}>
          {kyc.rejectionReason ?? t('We could not verify the information you provided.')} {t('Update your details and submit again.')}
        </Banner>
      )}
      <div aria-live="polite" className="sr-only">
        {t('Step {current} of {total}: {name}', {
          current: WIZARD_STEPS.findIndex((s) => s.id === step) + 1,
          total: WIZARD_STEPS.length,
          name: t(WIZARD_STEPS.find((s) => s.id === step)?.label ?? ''),
        })}
      </div>
      {step === 'business' && <BusinessStep key="b" {...common} onNext={() => go('details')} />}
      {step === 'details' && (
        <DetailsStep key="d" {...common} onBack={() => go(prevStep('details'))} onNext={() => go(nextStep('details'))} />
      )}
      {step === 'documents' && (
        <DocumentsStep key="doc" {...common} onBack={() => go(prevStep('documents'))} onNext={() => go(nextStep('documents'))} />
      )}
      {step === 'payout' && <PayoutStep key="p" {...common} onBack={() => go(prevStep('payout'))} onNext={() => go(nextStep('payout'))} />}
      {step === 'review' && <ReviewStep key="r" {...common} onBack={() => go(prevStep('review'))} onEdit={go} />}
      <FocusOnStep step={step} active={moved} />
    </div>
  );
}

/** After the user moves between steps, put focus on the new step heading (first render keeps the browser default). */
function FocusOnStep({ step, active }: { step: WizardStepId; active: boolean }) {
  useEffect(() => {
    if (!active) return;
    const h = document.querySelector<HTMLElement>('.wizard-card h2');
    h?.focus();
    window.scrollTo?.({ top: 0 });
  }, [step, active]);
  return null;
}

export function OnboardingPage() {
  useDocumentTitle(t('Verify your identity'));
  const qc = useQueryClient();
  const { account, refresh } = useSession();
  const q = useQuery({
    queryKey: kycKey,
    queryFn: getKyc,
    staleTime: 0,
    // In development KYC auto-approves a few seconds after submit; poll while we wait for a decision. The same poll (every 3 s, faster than the 5 s the
    // face verification needs) is what flips the e-mail pop-up and the status card when the video arrives.
    refetchInterval: (query) => (query.state.data?.status === 'pending_review' ? 3000 : false),
  });
  const kyc = q.data;

  // Keep the session (Live switch, banners) in step with the KYC status the server reports.
  useEffect(() => {
    if (kyc && account && kyc.status !== account.kycStatus) void refresh();
  }, [kyc?.status, account?.kycStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  // The pop-up about the e-mail opens when a save TURNS the application into "in review" and the face video is still to come: that is the submit.
  const [faceDialog, setFaceDialog] = useState(false);
  const save = (k: KycStateDto) => {
    const before = qc.getQueryData<KycStateDto>(kycKey);
    qc.setQueryData(kycKey, k);
    if (before?.status !== 'pending_review' && k.status === 'pending_review' && waitsForFace(k)) setFaceDialog(true);
  };

  let body;
  if (q.isPending) body = <PageSpinner label={t('Loading your verification…')} />;
  else if (q.isError || !kyc)
    body = (
      <Banner
        tone="bad"
        title={t('We couldn’t load your verification')}
        actions={
          <Button size="sm" onClick={() => void q.refetch()}>
            {t('Try again')}
          </Button>
        }
      >
        {q.error?.message ?? t('Please try again.')}
      </Banner>
    );
  else if (kyc.status === 'pending_review') body = <PendingView kyc={kyc} />;
  else if (kyc.status === 'approved') body = <ApprovedView kyc={kyc} />;
  else if (isEditableStatus(kyc.status)) body = <Wizard kyc={kyc} onSaved={save} />;

  return (
    <>
      <PageHeader
        title={t('Verify your identity')}
        subtitle={t('Confirm who you are to unlock live payments and payouts. Test mode works without it.')}
      />
      {body}
      {kyc?.face && <FaceEmailDialog open={faceDialog} onClose={() => setFaceDialog(false)} face={kyc.face} />}
    </>
  );
}
