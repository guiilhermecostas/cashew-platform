import { isApiError } from '../../lib/api';

/** "Try again in 45 seconds." / "…in 2 minutes." */
export function retryHint(seconds?: number): string {
  if (!seconds) return 'Please wait a moment and try again.';
  if (seconds < 90) return `Try again in ${seconds} second${seconds === 1 ? '' : 's'}.`;
  const m = Math.ceil(seconds / 60);
  return `Try again in ${m} minutes.`;
}

export const GENERIC_ERROR = 'Something went wrong. Please try again.';

/** Friendly message for the e-mail-code steps (start / verify / resend), or null when the caller must handle the code itself. */
export function codeStepMessage(err: unknown): string {
  if (!isApiError(err)) return GENERIC_ERROR;
  if (err.status === 429 || err.code === 'rate_limited') return `Too many attempts. ${retryHint(err.retryAfter)}`;
  if (err.code === 'network_error') return err.message;
  return err.message || GENERIC_ERROR;
}
