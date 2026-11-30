import { FALLBACK_FEE_RATES, computeFee, parseMajorToMinor, type Currency, type FeeRate } from '@cashew/shared';

/**
 * The landing page's "what do you receive" calculator. It uses the platform's DEFAULT rates (the very same constants the API falls back to and the staff
 * console seeds the default rules with) and the very same arithmetic (`computeFee`): there is no second copy of a price here. An account may have its own
 * rates, which the page says. Pure functions, no I/O.
 */
export type CalcMethodId = 'pix' | 'card_usd' | 'card_eur' | 'mbway';

export interface CalcMethod {
  id: CalcMethodId;
  currency: Currency;
  rate: FeeRate;
  /** The amount shown when the page opens (minor units). */
  sample: number;
}

/** The order of the tabs. MB WAY is EUR only; the customer pays Portuguese VAT on top, which does not touch what the merchant receives. */
export const CALC_METHODS: readonly CalcMethod[] = [
  { id: 'pix', currency: 'BRL', rate: FALLBACK_FEE_RATES.BRL, sample: 60_000 },
  { id: 'card_usd', currency: 'USD', rate: FALLBACK_FEE_RATES.USD, sample: 10_000 },
  { id: 'card_eur', currency: 'EUR', rate: FALLBACK_FEE_RATES.EUR, sample: 10_000 },
  { id: 'mbway', currency: 'EUR', rate: FALLBACK_FEE_RATES.EUR, sample: 10_000 },
];

export const CALC_MAX_AMOUNT = 99_999_999; // the API's own limit (MAX_CHARGE)

export interface CalcResult {
  amount: number;
  fee: number;
  net: number;
  /** fee / amount as a percentage with two decimals (0 when the amount is 0). */
  effectivePercent: number;
}

/** What the merchant receives for `amount` (minor units) with `method`'s default rate. */
export function calculate(method: CalcMethod, amount: number): CalcResult {
  const safe = Number.isSafeInteger(amount) && amount >= 0 && amount <= CALC_MAX_AMOUNT ? amount : 0;
  const { fee, net } = computeFee(safe, method.rate);
  return { amount: safe, fee, net, effectivePercent: safe === 0 ? 0 : Math.round((fee / safe) * 10_000) / 100 };
}

/**
 * What a person typed ("600", "600,00", "1.234,56", "1,234.56") as minor units, or null when it is not an amount. Both decimal marks are understood: with both
 * kinds present the LAST one is the decimal mark; a single mark followed by exactly three digits ("1.234") is a thousands mark; any other single mark is decimal.
 */
export function parseTypedAmount(input: string): number | null {
  const s = input.trim().replace(/\s/g, '');
  if (!/^[\d.,]+$/.test(s)) return null;
  const marks = s.match(/[.,]/g) ?? [];
  if (marks.length === 0) return parseMajorToMinor(s);
  const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  const head = s.slice(0, last).replace(/[.,]/g, '');
  const tail = s.slice(last + 1);
  const decimal = new Set(marks).size === 2 || (marks.length === 1 && tail.length !== 3);
  return parseMajorToMinor(decimal ? `${head || '0'}.${tail}` : `${head}${tail}`);
}
