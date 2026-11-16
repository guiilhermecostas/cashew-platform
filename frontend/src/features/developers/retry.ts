import { DEFAULT_WEBHOOK_RETRY, WEBHOOK_LIMITS, retryDelaySeconds, type WebhookRetry } from '@cashew/shared';
import { t, tn } from '../../i18n';

/** A wait in plain words: 30 seconds, 1 minute, 15 minutes, 1 hour, 24 hours. */
export function waitText(seconds: number): string {
  if (seconds < 60) return tn(seconds, '{n} second', '{n} seconds');
  if (seconds < 3_600) return tn(Math.round(seconds / 60), '{n} minute', '{n} minutes');
  return tn(Math.round(seconds / 3_600), '{n} hour', '{n} hours');
}
/** 30 s, 5 min, 2 h: symbols of the units, the same in every language. */
const waitShort = (seconds: number) =>
  seconds < 60 ? `${seconds} s` : seconds < 3_600 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 3_600)} h`;

/** The choices of the "wait between attempts" control: the progressive schedule, or one fixed wait. */
export const PROGRESSIVE = 'progressive';
export const waitOptions = (): { value: string; label: string }[] => [
  { value: PROGRESSIVE, label: t('Progressive ({waits})', { waits: WEBHOOK_LIMITS.retryDelaysSeconds.map(waitShort).join(', ') }) },
  ...WEBHOOK_LIMITS.retry.delayChoicesSeconds.map((s) => ({ value: String(s), label: t('{wait}, every time', { wait: waitText(s) }) })),
];
export const attemptOptions = () =>
  Array.from({ length: WEBHOOK_LIMITS.maxAttempts - WEBHOOK_LIMITS.retry.minAttempts + 1 }, (_, i) => {
    const n = WEBHOOK_LIMITS.retry.minAttempts + i;
    return { value: String(n), label: n === 1 ? t('1 (never retry)') : String(n) };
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
  if (r.maxAttempts <= 1) return t('A failed delivery is not retried: 1 attempt in total.');
  const w = Array.from({ length: r.maxAttempts - 1 }, (_, i) => waitText(retryDelaySeconds(r, i + 1)));
  const max = r.maxAttempts;
  // One sentence per length of the schedule (a fixed wait always says the first), so no sentence is ever assembled from pieces.
  if (r.delaySeconds !== null || w.length === 1)
    return t('If a delivery fails we try again after {w1}, up to {max} attempts in total.', { w1: w[0]!, max });
  if (w.length === 2)
    return t('If a delivery fails we try again after {w1}, then {w2}, up to {max} attempts in total.', { w1: w[0]!, w2: w[1]!, max });
  if (w.length === 3)
    return t('If a delivery fails we try again after {w1}, then {w2}, then {w3}, up to {max} attempts in total.', {
      w1: w[0]!,
      w2: w[1]!,
      w3: w[2]!,
      max,
    });
  return t('If a delivery fails we try again after {w1}, then {w2}, then {w3}, and so on, up to {max} attempts in total.', {
    w1: w[0]!,
    w2: w[1]!,
    w3: w[2]!,
    max,
  });
}

/** The policy in a few words, for the endpoint card. */
export function retryShort(r: WebhookRetry): string {
  if (r.maxAttempts <= 1) return t('1 attempt, no retries');
  return r.delaySeconds === null
    ? t('{max} attempts, progressive', { max: r.maxAttempts })
    : t('{max} attempts, every {wait}', { max: r.maxAttempts, wait: waitShort(r.delaySeconds) });
}
