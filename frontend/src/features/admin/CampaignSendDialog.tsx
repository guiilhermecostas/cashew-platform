import { useEffect, useState, type FormEvent } from 'react';
import { CAMPAIGN_CONFIRM_WORD, type CampaignType } from '@cashew/shared';
import { Banner, Button, Dialog, Input } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatNumber } from '../../lib/format';
import { useSubmit } from '../../lib/hooks';
import { rich, t } from '../../i18n';
import { startCampaign } from './engagementApi';
import { useStaff } from './session';

const CODE = /^\d{6}$/;

/**
 * Starting (or scheduling) a campaign is the most far-reaching thing the console does, so it asks for everything at once: the typed word, the exact
 * number of recipients (the server re-counts and refuses if it changed) and a FRESH authenticator code that is spent by this one send. If the
 * confirmation window is closed, the first step is to unlock it with a code; the send then needs the NEXT code (a code cannot be used twice).
 */
export function CampaignSendDialog({
  open,
  onClose,
  campaignId,
  type,
  count,
  onStarted,
}: {
  open: boolean;
  onClose: () => void;
  campaignId: string;
  type: CampaignType;
  count: number;
  onStarted: () => void;
}) {
  const { hasStepUp, reauth } = useStaff();
  const word = CAMPAIGN_CONFIRM_WORD[type];
  const [unlocked, setUnlocked] = useState(true);
  const [typed, setTyped] = useState('');
  const [when, setWhen] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (open) setUnlocked(hasStepUp());
    else {
      setTyped('');
      setWhen('');
      setCode('');
      setErrors({});
      setFailure(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read when the dialog opens only
  }, [open]);

  const [submit, pending] = useSubmit(async () => {
    setFailure(null);
    const c = code.trim();
    if (!CODE.test(c)) {
      setErrors({ code: t('Enter the 6-digit code from your authenticator app') });
      return;
    }
    if (!unlocked) {
      try {
        await reauth(c);
        setUnlocked(true);
        setCode('');
        setErrors({});
      } catch (e) {
        setErrors({ code: isApiError(e) ? e.message : t('We could not check that code.') });
        setCode('');
      }
      return;
    }
    if (typed.trim() !== word) {
      setErrors({ typed: t('Type {word} to confirm', { word }) });
      return;
    }
    let scheduledAt: string | null = null;
    if (when) {
      const at = new Date(when).getTime();
      if (!(at >= Date.now() + 60_000)) {
        setErrors({ when: t('Choose a time at least a minute from now') });
        return;
      }
      scheduledAt = new Date(at).toISOString();
    }
    try {
      await startCampaign(campaignId, { confirmCount: count, confirmWord: typed.trim(), totpCode: c, scheduledAt });
      onStarted();
      onClose();
    } catch (e) {
      setCode('');
      if (isApiError(e) && e.code === 'recent_auth_required') {
        setUnlocked(false);
        setErrors({ code: t('The confirmation window closed. Enter a code to unlock it.') });
      } else if (isApiError(e) && e.code === 'mfa_invalid') setErrors({ code: e.message });
      else setFailure(isApiError(e) ? e.message : t('Something went wrong. Nothing was sent.'));
    }
  });

  return (
    <Dialog
      open={open}
      onClose={pending ? () => undefined : onClose}
      title={type === 'service' ? t('Send this service message?') : t('Send this campaign?')}
      description={
        count === 1
          ? rich(
              'It will be e-mailed to <b>{count}</b> person. This cannot be undone once it starts.',
              { b: (c) => <b>{c}</b> },
              { count: formatNumber(count) },
            )
          : rich(
              'It will be e-mailed to <b>{count}</b> people. This cannot be undone once it starts.',
              { b: (c) => <b>{c}</b> },
              { count: formatNumber(count) },
            )
      }
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" type="submit" form="campaign-send-form" loading={pending} loadingLabel={t('Working…')}>
            {unlocked ? (when ? t('Schedule') : t('Send now')) : t('Unlock')}
          </Button>
        </>
      }
    >
      <form
        id="campaign-send-form"
        className="stack stack-3"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
      >
        {failure && (
          <Banner tone="bad" title={t('It was not sent')}>
            {failure}
          </Banner>
        )}
        {type === 'service' && (
          <Banner tone="warn" title={t('Service message')}>
            {t('It goes to every verified user, whatever their marketing choice. Use it only for security, legal or account notices.')}
          </Banner>
        )}
        {unlocked ? (
          <>
            <Input
              data-autofocus=""
              label={t('Type {word} to confirm', { word })}
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                setErrors((x) => ({ ...x, typed: '' }));
              }}
              error={errors.typed || undefined}
              autoComplete="off"
              spellCheck={false}
            />
            <Input
              label={t('Schedule (optional)')}
              type="datetime-local"
              value={when}
              onChange={(e) => {
                setWhen(e.target.value);
                setErrors((x) => ({ ...x, when: '' }));
              }}
              error={errors.when || undefined}
              hint={t('Leave empty to start now. Recipients are chosen when it starts.')}
            />
          </>
        ) : (
          <p className="muted small">
            {t('Your confirmation window is closed. Enter a code to unlock it; the send will then ask for the next code.')}
          </p>
        )}
        <Input
          {...(unlocked ? {} : { 'data-autofocus': '' })}
          label={t('Authenticator code')}
          hint={unlocked ? t('A fresh code, used only by this send.') : t('Wait for the next code if you just used one.')}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          className="control-code"
          value={code}
          onChange={(e) => {
            setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
            setErrors((x) => ({ ...x, code: '' }));
          }}
          error={errors.code || undefined}
          required
        />
      </form>
    </Dialog>
  );
}
