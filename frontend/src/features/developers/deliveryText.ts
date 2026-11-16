import type { WebhookAttemptDto, WebhookDeliveryDto } from '@cashew/shared';
import { t, tc } from '../../i18n';
import { deliveryStateText, ERROR_TEXT } from './sharedTexts';

export { ERROR_TEXT } from './sharedTexts';

export const deliveryTone = (d: Pick<WebhookDeliveryDto, 'status' | 'attempt'>) =>
  d.status === 'delivered' ? 'good' : d.status === 'failed' ? 'bad' : d.attempt > 0 ? 'warn' : 'info';
export const deliveryLabel = (d: Pick<WebhookDeliveryDto, 'status' | 'attempt'>) =>
  deliveryStateText(d.status === 'delivered' ? 'delivered' : d.status === 'failed' ? 'failed' : d.attempt > 0 ? 'retrying' : 'scheduled');

/** "HTTP 500", "Timed out"… the one-line outcome of the last attempt. */
export const outcomeText = (d: Pick<WebhookDeliveryDto, 'responseStatus' | 'error'>) =>
  d.error && d.error !== 'http_error' && d.error !== 'redirect_not_followed'
    ? t(ERROR_TEXT[d.error])
    : d.responseStatus !== null
      ? d.error === 'redirect_not_followed'
        ? t('HTTP {status} (redirect not followed)', { status: d.responseStatus })
        : `HTTP ${d.responseStatus}`
      : null;

/** An attempt succeeded when the receiver answered 2xx. */
export const attemptSucceeded = (a: Pick<WebhookAttemptDto, 'responseStatus' | 'error'>) =>
  a.error === null && a.responseStatus !== null && a.responseStatus >= 200 && a.responseStatus < 300;

/** Failures where nothing was even sent, as opposed to a server that did not answer. */
const NOT_SENT = new Set<string>(['endpoint_disabled', 'payload_too_large', 'blocked_address', 'invalid_url', 'internal_error']);
export const noAnswerText = (error: WebhookAttemptDto['error']) =>
  error && NOT_SENT.has(error) ? t('No request was sent.') : t('Your server did not answer.');

/** Why a response has no body to show. */
export const noBodyText = (contentType: string | null) =>
  contentType && !/text\/|json|xml|javascript|x-www-form-urlencoded/i.test(contentType)
    ? t('The response was not text.')
    : t('No response body.');

/** The status filter of the delivery log (the empty value = no filter). */
export const deliveryStatusFilters = () => [
  { value: '', label: t('All statuses') },
  { value: 'delivered', label: tc('delivery', 'Delivered') },
  { value: 'failed', label: tc('delivery', 'Failed') },
  { value: 'scheduled', label: t('Retrying or waiting') },
];
