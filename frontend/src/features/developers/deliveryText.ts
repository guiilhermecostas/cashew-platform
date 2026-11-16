import type { WebhookAttemptDto, WebhookDeliveryDto } from '@cashew/shared';

export const ERROR_TEXT: Record<NonNullable<WebhookDeliveryDto['error']>, string> = {
  http_error: 'Your endpoint answered with an error',
  redirect_not_followed: 'Redirect (we never follow redirects)',
  timeout: 'Timed out',
  connection_failed: 'Could not connect',
  dns_failed: 'DNS lookup failed',
  tls_error: 'TLS / certificate error',
  blocked_address: 'Address not allowed',
  invalid_url: 'URL not allowed',
  payload_too_large: 'Payload too large',
  endpoint_disabled: 'Endpoint was disabled',
  internal_error: 'Internal error, will retry',
};

export const deliveryTone = (d: Pick<WebhookDeliveryDto, 'status' | 'attempt'>) =>
  d.status === 'delivered' ? 'good' : d.status === 'failed' ? 'bad' : d.attempt > 0 ? 'warn' : 'info';
export const deliveryLabel = (d: Pick<WebhookDeliveryDto, 'status' | 'attempt'>) =>
  d.status === 'delivered' ? 'Delivered' : d.status === 'failed' ? 'Failed' : d.attempt > 0 ? 'Retrying' : 'Scheduled';

/** "HTTP 500", "Timed out"… the one-line outcome of the last attempt. */
export const outcomeText = (d: Pick<WebhookDeliveryDto, 'responseStatus' | 'error'>) =>
  d.error && d.error !== 'http_error' && d.error !== 'redirect_not_followed'
    ? ERROR_TEXT[d.error]
    : d.responseStatus !== null
      ? `HTTP ${d.responseStatus}${d.error === 'redirect_not_followed' ? ' (redirect not followed)' : ''}`
      : null;

/** An attempt succeeded when the receiver answered 2xx. */
export const attemptSucceeded = (a: Pick<WebhookAttemptDto, 'responseStatus' | 'error'>) =>
  a.error === null && a.responseStatus !== null && a.responseStatus >= 200 && a.responseStatus < 300;

/** Failures where nothing was even sent, as opposed to a server that did not answer. */
const NOT_SENT = new Set<string>(['endpoint_disabled', 'payload_too_large', 'blocked_address', 'invalid_url', 'internal_error']);
export const noAnswerText = (error: WebhookAttemptDto['error']) =>
  error && NOT_SENT.has(error) ? 'No request was sent.' : 'Your server did not answer.';

/** Why a response has no body to show. */
export const noBodyText = (contentType: string | null) =>
  contentType && !/text\/|json|xml|javascript|x-www-form-urlencoded/i.test(contentType)
    ? 'The response was not text.'
    : 'No response body.';

export const DELIVERY_STATUS_FILTERS = [
  { value: '', label: 'All statuses' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'failed', label: 'Failed' },
  { value: 'scheduled', label: 'Retrying or waiting' },
] as const;
