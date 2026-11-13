import { useId } from 'react';
import { WEBHOOK_EVENTS, type WebhookEventName } from '@cashew/shared';
import { Icon } from '../../components/ui';

export const EVENT_LABELS: Record<WebhookEventName, string> = {
  'payment.succeeded': 'A payment succeeded',
  'payment.failed': 'A payment failed',
  'payment.refunded': 'A payment was refunded',
  'payout.paid': 'A payout was paid',
  'payout.failed': 'A payout failed',
};

/**
 * "Events to send": one flowing, wrapping group of toggle chips. Each chip is a real checkbox (keyboard, screen readers, form semantics)
 * inside a fieldset with a legend; the chip is only its visual state (checked = filled orange with a tick).
 */
export function EventChips({
  value,
  onChange,
  error,
}: {
  value: readonly WebhookEventName[];
  onChange: (next: WebhookEventName[]) => void;
  error?: string | undefined;
}) {
  const errId = useId();
  const all = value.length === WEBHOOK_EVENTS.length;
  return (
    <fieldset className="event-chips" aria-describedby={error ? errId : undefined}>
      <legend>Events to send</legend>
      <div className="chip-flow">
        {WEBHOOK_EVENTS.map((ev) => (
          <label key={ev} className="chip-toggle" title={EVENT_LABELS[ev]}>
            <input
              type="checkbox"
              checked={value.includes(ev)}
              onChange={(e) => onChange(WEBHOOK_EVENTS.filter((x) => (x === ev ? e.target.checked : value.includes(x))))}
            />
            <span>{ev}</span>
          </label>
        ))}
        <button type="button" className="chip-link" onClick={() => onChange(all ? [] : [...WEBHOOK_EVENTS])}>
          {all ? 'Clear all' : 'Select all'}
        </button>
      </div>
      {error && (
        <div id={errId} role="alert" className="field-error">
          <Icon name="alert" />
          <span>{error}</span>
        </div>
      )}
    </fieldset>
  );
}
