import { useEffect, useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { WebhookDeliveryDto, WebhookDto, WebhookEventType } from '@cashew/shared';
import { Banner, Button, Dialog } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { rich, t } from '../../i18n';
import { sendTestEvent } from './api';
import { TEST_EVENT_TEXT } from './sharedTexts';

const CONNECTION = 'webhook.test' as const;
const SAMPLES = ['payment.succeeded', 'payment.failed', 'payment.refunded', 'payout.paid', 'payout.failed'] as const;

/**
 * "Send test event": pick what to send. The connection test works on every endpoint; samples of the real events only on TEST endpoints, so a
 * live endpoint can never be handed a "payment" that somebody might act on.
 */
export function TestEventDialog({
  hook,
  open,
  onClose,
  onSent,
}: {
  hook: WebhookDto;
  open: boolean;
  onClose: () => void;
  onSent: (d: WebhookDeliveryDto) => void;
}) {
  const name = useId();
  const [type, setType] = useState<WebhookEventType>('webhook.test');
  useEffect(() => {
    if (open) setType('webhook.test');
  }, [open]);
  const send = useMutation({ mutationFn: () => sendTestEvent(hook.id, type), onSuccess: (r) => onSent(r.delivery) });
  const options: WebhookEventType[] = hook.mode === 'test' ? [CONNECTION, ...SAMPLES] : [CONNECTION];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('Send a test event')}
      description={t('Sent now, signed like a real event, to this endpoint only. One attempt, no retries.')}
      footer={
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" loading={send.isPending} loadingLabel={t('Sending…')} onClick={() => send.mutate()}>
            {t('Send test event')}
          </Button>
        </>
      }
    >
      <div className="stack">
        {send.isError && <Banner tone="bad">{isApiError(send.error) ? send.error.message : t('Could not send the test event.')}</Banner>}
        <fieldset className="test-options">
          <legend className="sr-only">{t('Event to send')}</legend>
          {options.map((o) => (
            <label key={o} className="test-option">
              <input type="radio" name={name} value={o} checked={type === o} onChange={() => setType(o)} />
              <span>
                <strong className={o === CONNECTION ? undefined : 'mono'}>
                  {o === CONNECTION ? t(TEST_EVENT_TEXT[o].label) : TEST_EVENT_TEXT[o].label}
                </strong>
                <span className="small muted">{t(TEST_EVENT_TEXT[o].description)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {hook.mode === 'test' ? (
          <p className="small muted" style={{ margin: 0 }}>
            {rich(
              'Sample events carry <code>"simulated": true</code>: nothing was charged and nothing was paid out. Ignore them in your own books.',
              {
                code: (c) => <code>{c}</code>,
              },
            )}
          </p>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>
            {t(
              'Samples of payments and withdrawals are only sent to Test endpoints, so a live endpoint is never given an event that looks real.',
            )}
          </p>
        )}
      </div>
    </Dialog>
  );
}
