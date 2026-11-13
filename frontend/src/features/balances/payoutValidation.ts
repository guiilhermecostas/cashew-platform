import { parseMajorToMinor } from '@cashew/shared';
import { minorToMajor } from '../payments/money';

export const PAYOUT_MIN = 100; // 1.00
export const PAYOUT_MAX = 99_999_999_99;

export type PayoutAmountResult = { ok: true; minor: number } | { ok: false; message: string };

/** Validates a payout amount typed in major units against the available balance (all comparisons on integer minor units). */
export function validatePayoutAmount(
  input: string,
  availableMinor: number,
  formatAmount: (minor: number) => string = minorToMajor,
): PayoutAmountResult {
  if (!input.trim()) return { ok: false, message: 'Enter an amount.' };
  const minor = parseMajorToMinor(input);
  if (minor === null) return { ok: false, message: 'Use numbers only, with at most 2 decimals (e.g. 150.00).' };
  if (minor < PAYOUT_MIN) return { ok: false, message: `The minimum payout is ${formatAmount(PAYOUT_MIN)}.` };
  if (availableMinor < PAYOUT_MIN) return { ok: false, message: 'You have no available balance to pay out yet.' };
  if (minor > availableMinor) return { ok: false, message: `You can pay out at most ${formatAmount(availableMinor)}.` };
  if (minor > PAYOUT_MAX) return { ok: false, message: 'That amount is too large for a single payout.' };
  return { ok: true, minor };
}
