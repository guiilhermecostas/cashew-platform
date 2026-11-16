import { isApiError } from '../../lib/api';
import { msg, t, tn } from '../../i18n';

/** "Try again in 45 seconds." / "…in 2 minutes." */
export function retryHint(seconds?: number): string {
  if (!seconds) return t('Please wait a moment and try again.');
  if (seconds < 90) return tn(seconds, 'Try again in {n} second.', 'Try again in {n} seconds.');
  const m = Math.ceil(seconds / 60);
  return t('Try again in {n} minutes.', { n: m });
}

export const GENERIC_ERROR = msg('Something went wrong. Please try again.'); // English; translate where it is shown: t(GENERIC_ERROR)

/** Friendly message for the e-mail-code steps (start / verify / resend), or null when the caller must handle the code itself. */
export function codeStepMessage(err: unknown): string {
  if (!isApiError(err)) return t(GENERIC_ERROR);
  if (err.status === 429 || err.code === 'rate_limited') return t('Too many attempts. {hint}', { hint: retryHint(err.retryAfter) });
  if (err.code === 'network_error') return err.message;
  return err.message || t(GENERIC_ERROR);
}
