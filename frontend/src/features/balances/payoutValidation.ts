import { formatWithdrawalAmount, parseMajorToMinor, type Currency } from '@cashew/shared';

export const PAYOUT_MAX = 99_999_999_99;

export type PayoutAmountResult = { ok: true; minor: number } | { ok: false; message: string };

/**
 * Validates a withdrawal amount typed in major units against the available balance and the minimum of the balance's own currency (all comparisons on
 * integer minor units). The server is the authority: this only tells the user before the round trip.
 */
export function validateWithdrawalAmount(input: string, availableMinor: number, currency: Currency, minimum: number): PayoutAmountResult {
  if (!input.trim()) return { ok: false, message: 'Enter an amount.' };
  const minor = parseMajorToMinor(input);
  if (minor === null) return { ok: false, message: 'Use numbers only, with at most 2 decimals (e.g. 150.00).' };
  if (minor < minimum) return { ok: false, message: `The minimum withdrawal is ${formatWithdrawalAmount(minimum, currency)}.` };
  if (availableMinor < minimum) return { ok: false, message: 'Your available balance is below the minimum withdrawal.' };
  if (minor > availableMinor)
    return { ok: false, message: `You can withdraw at most ${formatWithdrawalAmount(availableMinor, currency)}.` };
  if (minor > PAYOUT_MAX) return { ok: false, message: 'That amount is too large for a single withdrawal.' };
  return { ok: true, minor };
}
