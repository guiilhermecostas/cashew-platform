import { useEffect, useState, type FormEvent } from 'react';
import { CAMPAIGN_CONFIRM_WORD, type CampaignType } from '@cashew/shared';
import { Banner, Button, Dialog, Input } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { formatNumber } from '../../lib/format';
import { useSubmit } from '../../lib/hooks';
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
      setErrors({ code: 'Enter the 6-digit code from your authenticator app' });
      return;
    }
    if (!unlocked) {
      try {
        await reauth(c);
        setUnlocked(true);
        setCode('');
        setErrors({});
      } catch (e) {
        setErrors({ code: isApiError(e) ? e.message : 'We could not check that code.' });
        setCode('');
      }
      return;
    }
    if (typed.trim() !== word) {
      setErrors({ typed: `Type ${word} to confirm` });
      return;
    }
    let scheduledAt: string | null = null;
    if (when) {
      const t = new Date(when).getTime();
      if (!(t >= Date.now() + 60_000)) {
        setErrors({ when: 'Choose a time at least a minute from now' });
        return;
      }
      scheduledAt = new Date(t).toISOString();
    }
    try {
      await startCampaign(campaignId, { confirmCount: count, confirmWord: typed.trim(), totpCode: c, scheduledAt });
      onStarted();
      onClose();
    } catch (e) {
      setCode('');
      if (isApiError(e) && e.code === 'recent_auth_required') {
        setUnlocked(false);
        setErrors({ code: 'The confirmation window closed. Enter a code to unlock it.' });
      } else if (isApiError(e) && e.code === 'mfa_invalid') setErrors({ code: e.message });
      else setFailure(isApiError(e) ? e.message : 'Something went wrong. Nothing was sent.');
    }
  });

  return (
    <Dialog
      open={open}
      onClose={pending ? () => undefined : onClose}
      title={type === 'service' ? 'Send this service message?' : 'Send this campaign?'}
      description={
        <>
          It will be e-mailed to <b>{formatNumber(count)}</b> {count === 1 ? 'person' : 'people'}. This cannot be undone once it starts.
        </>
      }
      dismissable={false}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="campaign-send-form" loading={pending} loadingLabel="Working…">
            {unlocked ? (when ? 'Schedule' : 'Send now') : 'Unlock'}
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
          <Banner tone="bad" title="It was not sent">
            {failure}
          </Banner>
        )}
        {type === 'service' && (
          <Banner tone="warn" title="Service message">
            It goes to every verified user, whatever their marketing choice. Use it only for security, legal or account notices.
          </Banner>
        )}
        {unlocked ? (
          <>
            <Input
              data-autofocus=""
              label={`Type ${word} to confirm`}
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
              label="Schedule (optional)"
              type="datetime-local"
              value={when}
              onChange={(e) => {
                setWhen(e.target.value);
                setErrors((x) => ({ ...x, when: '' }));
              }}
              error={errors.when || undefined}
              hint="Leave empty to start now. Recipients are chosen when it starts."
            />
          </>
        ) : (
          <p className="muted small">
            Your confirmation window is closed. Enter a code to unlock it; the send will then ask for the next code.
          </p>
        )}
        <Input
          {...(unlocked ? {} : { 'data-autofocus': '' })}
          label="Authenticator code"
          hint={unlocked ? 'A fresh code, used only by this send.' : 'Wait for the next code if you just used one.'}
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
