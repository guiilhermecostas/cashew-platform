import { useEffect, useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { WebhookDeliveryDto, WebhookDto, WebhookEventType } from '@cashew/shared';
import { Banner, Button, Dialog } from '../../components/ui';
import { isApiError } from '../../lib/api';
import { sendTestEvent } from './api';

const CONNECTION: { type: WebhookEventType; label: string; description: string } = {
  type: 'webhook.test',
  label: 'Connection test',
  description: 'A short message (webhook.test). Checks that we can reach your server and that your signature check accepts our request.',
};
const SAMPLES: { type: WebhookEventType; label: string; description: string }[] = [
  { type: 'payment.succeeded', label: 'payment.succeeded', description: 'Sample of the event you get when a payment succeeds.' },
  { type: 'payment.failed', label: 'payment.failed', description: 'Sample of the event you get when a card is declined.' },
  { type: 'payment.refunded', label: 'payment.refunded', description: 'Sample of the event you get when a refund is booked.' },
  { type: 'payout.paid', label: 'payout.paid', description: 'Sample of the event you get when a withdrawal is paid.' },
  { type: 'payout.failed', label: 'payout.failed', description: 'Sample of the event you get when a withdrawal fails.' },
];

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
  const options = hook.mode === 'test' ? [CONNECTION, ...SAMPLES] : [CONNECTION];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Send a test event"
      description="Sent now, signed like a real event, to this endpoint only. One attempt, no retries."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={send.isPending} loadingLabel="Sending…" onClick={() => send.mutate()}>
            Send test event
          </Button>
        </>
      }
    >
      <div className="stack">
        {send.isError && <Banner tone="bad">{isApiError(send.error) ? send.error.message : 'Could not send the test event.'}</Banner>}
        <fieldset className="test-options">
          <legend className="sr-only">Event to send</legend>
          {options.map((o) => (
            <label key={o.type} className="test-option">
              <input type="radio" name={name} value={o.type} checked={type === o.type} onChange={() => setType(o.type)} />
              <span>
                <strong className={o === CONNECTION ? undefined : 'mono'}>{o.label}</strong>
                <span className="small muted">{o.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {hook.mode === 'test' ? (
          <p className="small muted" style={{ margin: 0 }}>
            Sample events carry <code>"simulated": true</code>: nothing was charged and nothing was paid out. Ignore them in your own books.
          </p>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>
            Samples of payments and withdrawals are only sent to Test endpoints, so a live endpoint is never given an event that looks real.
          </p>
        )}
      </div>
    </Dialog>
  );
}
