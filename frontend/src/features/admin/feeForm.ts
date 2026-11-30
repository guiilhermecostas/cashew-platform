import { FEE_LIMITS, MAX_CHARGE, feeRulePairingProblem, type AdminFeeRuleUpsert, type FeeCurrency, type FeeMethod } from '@cashew/shared';
import { bpsToText, currencyLabel, installmentsLabel, methodLabel, minorToText, rateText } from '../../lib/fees';
import { msg, t, tServer } from '../../i18n';
import { METHOD_LABEL } from '../payments/meta';

/**
 * Pure helpers of the fee screens: turn what a person types ("2.9", "0,30") into the integers the API takes (basis points, minor units), and
 * the other way round, with the limits of the contract. Nothing here touches the network or React, so it is tested on its own.
 */

/** "12", "12.5", "12,50", ".5" → the value × 10^decimals as an integer; null for anything else (signs, letters, too many decimals, empty). */
export function parseDecimal(text: string, decimals = 2): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const [whole = '0', frac = ''] = t.split('.');
  if (frac.length > decimals) return null;
  const scaled = Number(whole || '0') * 10 ** decimals + Number(frac.padEnd(decimals, '0') || '0');
  return Number.isSafeInteger(scaled) ? scaled : null;
}

export { bpsToText, currencyLabel, installmentsLabel, methodLabel, minorToText, rateText };

export const METHOD_CHOICES: Array<{ value: FeeMethod; label: string }> = [
  { value: '*', label: msg('Any method') },
  { value: 'card', label: METHOD_LABEL.card },
  { value: 'apple_pay', label: METHOD_LABEL.apple_pay },
  { value: 'google_pay', label: METHOD_LABEL.google_pay },
  { value: 'pix', label: METHOD_LABEL.pix },
];
export const CURRENCY_CHOICES: Array<{ value: FeeCurrency; label: string }> = [
  { value: 'USD', label: 'USD' },
  { value: 'EUR', label: 'EUR' },
  { value: 'BRL', label: 'BRL' },
  { value: '*', label: msg('Any currency') },
];

export interface RuleForm {
  method: FeeMethod;
  currency: FeeCurrency;
  /** The number of installments as typed ("0" = any). */
  installments: string;
  /** Percentage as typed: "2.9". */
  percent: string;
  /** Fixed amount as typed, in the main unit of the currency: "0.30". */
  fixed: string;
}
export type RuleFormErrors = Partial<Record<'installments' | 'percent' | 'fixed' | 'currency', string>>;

export const emptyRuleForm = (over: Partial<RuleForm> = {}): RuleForm => ({
  method: '*',
  currency: 'USD',
  installments: '0',
  percent: '',
  fixed: '',
  ...over,
});

export function validateRuleForm(f: RuleForm): { errors: RuleFormErrors; value?: Omit<AdminFeeRuleUpsert, 'accountId'> } {
  const errors: RuleFormErrors = {};
  const percentBps = f.percent.trim() === '' ? 0 : parseDecimal(f.percent, 2);
  if (percentBps === null) errors.percent = t('Use a number with at most two decimals, like 2.9');
  else if (percentBps > FEE_LIMITS.maxPercentBps)
    errors.percent = t('The percentage cannot be more than {max}', { max: String(FEE_LIMITS.maxPercentBps / 100) });
  const fixedAmount = f.fixed.trim() === '' ? 0 : parseDecimal(f.fixed, 2);
  if (fixedAmount === null) errors.fixed = t('Use an amount with at most two decimals, like 0.30');
  else if (fixedAmount > FEE_LIMITS.maxFixedAmount)
    errors.fixed = t('The fixed amount cannot be more than {max}', { max: String(FEE_LIMITS.maxFixedAmount / 100) });
  const installments = /^\d{1,2}$/.test(f.installments.trim()) ? Number(f.installments) : null;
  if (installments === null || installments > FEE_LIMITS.maxInstallments)
    errors.installments = t('Use a whole number from 0 (any) to {max}', { max: String(FEE_LIMITS.maxInstallments) });
  const pairing = feeRulePairingProblem(f.method, f.currency); // Pix is only charged in BRL, and BRL is only paid with Pix
  if (pairing) errors.currency = tServer(pairing);
  if (Object.keys(errors).length) return { errors };
  return {
    errors,
    value: { method: f.method, currency: f.currency, installments: installments!, percentBps: percentBps!, fixedAmount: fixedAmount! },
  };
}

/** An amount typed in the main unit ("100", "49.90") as minor units for the preview, within what a charge can be; null when it is not usable yet. */
export function parseChargeAmount(text: string): number | null {
  const minor = parseDecimal(text, 2);
  return minor !== null && minor >= 1 && minor <= MAX_CHARGE ? minor : null;
}
