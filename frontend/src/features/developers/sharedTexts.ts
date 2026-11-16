import type { WebhookDeliveryStatus, WebhookErrorCode, WebhookEventName, WebhookEventType } from '@cashew/shared';
import { msg, tc } from '../../i18n';

/**
 * The texts that describe things defined in `shared` (webhook events, error codes, delivery states). The codes and event names themselves are API terms and
 * never change; what is said ABOUT them is English data that is translated where it is shown, with `t(TABLE[code])`. Listing every one here with `msg()`
 * lets `npm run i18n:check` extract them, and `sharedTexts.test.ts` fails when `shared` gains a code, an event or a state that is missing from these tables.
 */
export const ERROR_TEXT: Record<WebhookErrorCode, string> = {
  http_error: msg('Your endpoint answered with an error'),
  redirect_not_followed: msg('Redirect (we never follow redirects)'),
  timeout: msg('Timed out'),
  connection_failed: msg('Could not connect'),
  dns_failed: msg('DNS lookup failed'),
  tls_error: msg('TLS / certificate error'),
  blocked_address: msg('Address not allowed'),
  invalid_url: msg('URL not allowed'),
  payload_too_large: msg('Payload too large'),
  endpoint_disabled: msg('Endpoint was disabled'),
  internal_error: msg('Internal error, will retry'),
};

/** What each subscribable event means, in a few words (the tooltip of an event chip). */
export const EVENT_LABELS: Record<WebhookEventName, string> = {
  'payment.succeeded': msg('A payment succeeded'),
  'payment.failed': msg('A payment failed'),
  'payment.refunded': msg('A payment was refunded'),
  'payout.paid': msg('A payout was paid'),
  'payout.failed': msg('A payout failed'),
};

/**
 * The state of a delivery as the log shows it (`retrying` = scheduled again after a failed attempt). Contexts keep these words apart from the same words
 * on other screens ("Failed" for a payment is not "Failed" for a delivery).
 */
export const deliveryStateText = (state: WebhookDeliveryStatus | 'retrying'): string => {
  switch (state) {
    case 'delivered':
      return tc('delivery', 'Delivered');
    case 'failed':
      return tc('delivery', 'Failed');
    case 'scheduled':
      return tc('delivery', 'Scheduled');
    case 'retrying':
      return tc('delivery', 'Retrying');
  }
};

/** The "Send a test event" choices: the connection test and a sample of each real event. */
export const TEST_EVENT_TEXT: Record<WebhookEventType, { label: string; description: string }> = {
  'webhook.test': {
    label: msg('Connection test'),
    description: msg(
      'A short message (webhook.test). Checks that we can reach your server and that your signature check accepts our request.',
    ),
  },
  'payment.succeeded': { label: 'payment.succeeded', description: msg('Sample of the event you get when a payment succeeds.') },
  'payment.failed': { label: 'payment.failed', description: msg('Sample of the event you get when a card is declined.') },
  'payment.refunded': { label: 'payment.refunded', description: msg('Sample of the event you get when a refund is booked.') },
  'payout.paid': { label: 'payout.paid', description: msg('Sample of the event you get when a withdrawal is paid.') },
  'payout.failed': { label: 'payout.failed', description: msg('Sample of the event you get when a withdrawal fails.') },
};
