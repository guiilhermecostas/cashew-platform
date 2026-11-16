import { DEFAULT_WEBHOOK_RETRY, WEBHOOK_LIMITS, retryDelaySeconds, type WebhookRetry } from '@cashew/shared';

/** A wait in plain words: 30 seconds, 1 minute, 15 minutes, 1 hour, 24 hours. */
export function waitText(seconds: number): string {
  const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  if (seconds < 60) return unit(seconds, 'second');
  if (seconds < 3_600) return unit(Math.round(seconds / 60), 'minute');
  return unit(Math.round(seconds / 3_600), 'hour');
}
const waitShort = (seconds: number) =>
  seconds < 60 ? `${seconds} s` : seconds < 3_600 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 3_600)} h`;

/** The choices of the "wait between attempts" control: the progressive schedule, or one fixed wait. */
export const PROGRESSIVE = 'progressive';
export const WAIT_OPTIONS: { value: string; label: string }[] = [
  { value: PROGRESSIVE, label: `Progressive (${WEBHOOK_LIMITS.retryDelaysSeconds.map(waitShort).join(', ')})` },
  ...WEBHOOK_LIMITS.retry.delayChoicesSeconds.map((s) => ({ value: String(s), label: `${waitText(s)}, every time` })),
];
export const ATTEMPT_OPTIONS = Array.from({ length: WEBHOOK_LIMITS.maxAttempts - WEBHOOK_LIMITS.retry.minAttempts + 1 }, (_, i) => {
  const n = WEBHOOK_LIMITS.retry.minAttempts + i;
  return { value: String(n), label: n === 1 ? '1 (never retry)' : String(n) };
});

export const waitValue = (r: Pick<WebhookRetry, 'delaySeconds'>) => (r.delaySeconds === null ? PROGRESSIVE : String(r.delaySeconds));
export const retryFromForm = (attempts: string, wait: string): WebhookRetry => ({
  maxAttempts: Number(attempts),
  delaySeconds: wait === PROGRESSIVE ? null : Number(wait),
});
export const isDefaultRetry = (r: WebhookRetry) =>
  r.maxAttempts === DEFAULT_WEBHOOK_RETRY.maxAttempts && r.delaySeconds === DEFAULT_WEBHOOK_RETRY.delaySeconds;

/** The policy in a sentence, built from the shared numbers (the same ones the server applies). */
export function retrySummary(r: WebhookRetry): string {
  if (r.maxAttempts <= 1) return 'A failed delivery is not retried: 1 attempt in total.';
  const waits = Array.from({ length: r.maxAttempts - 1 }, (_, i) => waitText(retryDelaySeconds(r, i + 1)));
  const when =
    r.delaySeconds !== null ? `after ${waits[0]}` : `after ${waits.slice(0, 3).join(', then ')}${waits.length > 3 ? ', and so on' : ''}`;
  return `If a delivery fails we try again ${when}, up to ${r.maxAttempts} attempts in total.`;
}

/** The policy in a few words, for the endpoint card. */
export function retryShort(r: WebhookRetry): string {
  if (r.maxAttempts <= 1) return '1 attempt, no retries';
  return `${r.maxAttempts} attempts, ${r.delaySeconds === null ? 'progressive' : `every ${waitShort(r.delaySeconds)}`}`;
}
