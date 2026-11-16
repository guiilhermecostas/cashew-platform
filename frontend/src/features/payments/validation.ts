import { parseMajorToMinor } from '@cashew/shared';
import { t } from '../../i18n';

export const TEST_PAYMENT_MIN = 50;
export const TEST_PAYMENT_MAX = 99_999_999;

export type AmountResult = { ok: true; minor: number } | { ok: false; message: string };

/** Validates the "amount" field of the test-payment form (major units, e.g. "25.00"). */
export function validateTestPaymentAmount(input: string): AmountResult {
  if (!input.trim()) return { ok: false, message: t('Enter an amount.') };
  const minor = parseMajorToMinor(input);
  if (minor === null) return { ok: false, message: t('Use numbers only, with at most 2 decimals (e.g. 25.00).') };
  if (minor < TEST_PAYMENT_MIN) return { ok: false, message: t('The minimum is 0.50.') };
  if (minor > TEST_PAYMENT_MAX) return { ok: false, message: t('The maximum is 999,999.99.') };
  return { ok: true, minor };
}

/** The create-payment form validates exactly like the legacy test-payment form: same range (0.50 – 999,999.99). */
export const validatePaymentAmount = validateTestPaymentAmount;
