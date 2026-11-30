import { z } from 'zod';
import { CURRENCIES, type Currency } from './currency.js';
import { PAYMENT_METHODS, SUPPORTED_PAYMENT_METHODS, type PaymentMethod } from './enums.js';

/**
 * Fees (ADR-0015). A fee is configured per RULE: a percentage plus a fixed amount, for a payment method, a currency and a number of
 * installments. Rules belong either to one merchant or to the platform (the defaults). This file is the single source of the arithmetic and of
 * the "which rule applies" decision: the API, the staff console's preview and the tests all use the very same functions.
 */

export const FEE_LIMITS = {
  /** 50.00 %: far above any sensible price, low enough that a typing mistake (e.g. 500 instead of 5.00) is refused. */
  maxPercentBps: 5000,
  /** 1,000.00 in the currency's major unit. */
  maxFixedAmount: 100_000,
  /** 0 = "any number of installments"; 1 = a single payment; up to 24 instalments. */
  maxInstallments: 24,
  /** Charges are at most MAX_CHARGE (checkout.ts); the arithmetic itself stays exact (amount × 5000 < 2^53) up to this much. */
  maxAmount: Math.floor(Number.MAX_SAFE_INTEGER / 10_000),
} as const;

/** What a rule charges. `percentBps` = basis points (1/100 of a percent): 5 % = 500. `fixedAmount` = minor units (cents). */
export interface FeeRate {
  percentBps: number;
  fixedAmount: number;
}

/**
 * The fee of one payment: the percentage of the amount FIRST (rounded half up to a whole cent), THEN the fixed amount added.
 * The fee never exceeds the amount (a tiny payment cannot make the merchant owe money). `net` = amount − fee.
 *   5 % + $1.00 on $100.00 → percentage $5.00 + fixed $1.00 → fee $6.00, net $94.00.
 * Integers only: amounts are minor units. Anything that is not a safe non-negative integer is a programming error.
 */
export function computeFee(amount: number, rate: FeeRate): { fee: number; net: number } {
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > FEE_LIMITS.maxAmount) throw new RangeError('amount out of range');
  if (!Number.isInteger(rate.percentBps) || rate.percentBps < 0 || rate.percentBps > FEE_LIMITS.maxPercentBps)
    throw new RangeError('percentBps out of range');
  if (!Number.isInteger(rate.fixedAmount) || rate.fixedAmount < 0 || rate.fixedAmount > FEE_LIMITS.maxFixedAmount)
    throw new RangeError('fixedAmount out of range');
  const percentPart = Math.floor((amount * rate.percentBps + 5_000) / 10_000); // half up; exact: amount × 5000 stays far below 2^53
  const fee = Math.min(amount, percentPart + rate.fixedAmount);
  return { fee, net: amount - fee };
}

/** The platform's built-in rates (USD 2.9 % + 30¢, EUR 1.5 % + 25¢): the seed of the default rules and the last-resort fallback. */
export const FALLBACK_FEE_RATES: Record<Currency, FeeRate> = {
  USD: { percentBps: 290, fixedAmount: 30 },
  EUR: { percentBps: 150, fixedAmount: 25 },
  /** Pix: a placeholder until staff set the real price in Pricing (percent + fixed centavos). */
  BRL: { percentBps: 199, fixedAmount: 0 },
};

// ── rules ───────────────────────────────────────────────────────────────────
/** `*` = every method. */
export const FeeMethodSchema = z.union([z.literal('*'), z.enum(PAYMENT_METHODS)]);
export type FeeMethod = z.infer<typeof FeeMethodSchema>;
/** `*` = every currency. */
export const FeeCurrencySchema = z.union([z.literal('*'), z.enum(CURRENCIES)]);
export type FeeCurrency = z.infer<typeof FeeCurrencySchema>;
/** 0 = any number of installments; otherwise exactly that number. */
export const FeeInstallmentsSchema = z.number().int().min(0).max(FEE_LIMITS.maxInstallments);

export const PercentBpsSchema = z.number().int().min(0).max(FEE_LIMITS.maxPercentBps);
export const FixedAmountSchema = z.number().int().min(0).max(FEE_LIMITS.maxFixedAmount);

/**
 * Pix is the only way to be paid in BRL, and BRL is the only currency Pix has. A rule (or a preview) that pairs them any other way could never apply
 * to a payment, so it is refused instead of being saved and doing nothing. `*` fits any method or currency. Returns the reason, or null.
 */
export function feeRulePairingProblem(method: FeeMethod, currency: FeeCurrency): string | null {
  if (method === 'pix' && currency !== 'BRL' && currency !== '*') return 'Pix is only charged in BRL';
  if (currency === 'BRL' && method !== 'pix' && method !== '*') return 'BRL payments are only made with Pix';
  return null;
}

/** The part of a rule that identifies it: at most one rule exists per (scope, method, currency, installments). */
export interface FeeRuleKey {
  method: FeeMethod;
  currency: FeeCurrency;
  installments: number;
}
export interface ResolvableRule extends FeeRuleKey, FeeRate {
  /** `merchant` = a rule of this one merchant; `default` = a platform rule. */
  scope: 'merchant' | 'default';
}
export interface FeeQuery {
  method: PaymentMethod;
  currency: Currency;
  /** 1 = a single payment. */
  installments: number;
}

export const ruleMatches = (r: FeeRuleKey, q: FeeQuery): boolean =>
  (r.method === '*' || r.method === q.method) &&
  (r.currency === '*' || r.currency === q.currency) &&
  (r.installments === 0 || r.installments === q.installments);

/**
 * Order of precedence (documented in docs/fees.md): a MERCHANT rule always beats a platform default; inside the same scope the more specific
 * rule wins, looking first at installments, then at the method, then at the currency ("exact" beats "any"). HIGHER wins.
 * The weights are powers of two in that order, so each criterion outweighs all the lower ones together (8 > 4+2+1, 4 > 2+1, 2 > 1): the sum
 * compares exactly like a lexicographic comparison.
 */
const specificity = (r: ResolvableRule): number =>
  (r.scope === 'merchant' ? 8 : 0) + (r.installments !== 0 ? 4 : 0) + (r.method !== '*' ? 2 : 0) + (r.currency !== '*' ? 1 : 0);

/** The rule that applies to a payment, or null when none matches (the caller then uses FALLBACK_FEE_RATES). */
export function resolveRule<T extends ResolvableRule>(rules: readonly T[], q: FeeQuery): T | null {
  let best: T | null = null;
  for (const r of rules) {
    if (!ruleMatches(r, q)) continue;
    if (!best || specificity(r) > specificity(best)) best = r;
  }
  return best;
}

/** The number of installments that is shown for a rule's "any" (0) in listings: a single payment. */
export const SINGLE_PAYMENT = 1;

export interface ScheduleRow extends FeeRate {
  method: PaymentMethod;
  currency: Currency;
  installments: number;
  /** `merchant` / `default` = a rule applies; `fallback` = no rule matched and the built-in rate is used. */
  source: 'merchant' | 'default' | 'fallback';
}

/**
 * The effective schedule: for every currency × method (the methods Cash.ew processes, plus any method a rule names) the rate that applies to a
 * single payment, and one more row per installment count that any rule names. This is what a merchant is charged, row by row.
 */
export function effectiveSchedule<T extends ResolvableRule>(
  rules: readonly T[],
  opts: { methods?: readonly PaymentMethod[] } = {},
): Array<ScheduleRow & { rule: T | null }> {
  const named = new Set<PaymentMethod>(opts.methods ?? SUPPORTED_PAYMENT_METHODS);
  for (const r of rules) if (r.method !== '*') named.add(r.method);
  if (!opts.methods) {
    named.add('mbway'); // MB WAY and Pix are ways to be paid like any other: their rates (EUR only / BRL only) are always listed
    named.add('pix');
  }
  const methods = PAYMENT_METHODS.filter((m) => named.has(m));
  const counts = [
    SINGLE_PAYMENT,
    ...[...new Set(rules.map((r) => r.installments).filter((n) => n > SINGLE_PAYMENT))].sort((a, b) => a - b),
  ];
  const out: Array<ScheduleRow & { rule: T | null }> = [];
  for (const currency of CURRENCIES)
    for (const method of methods)
      for (const installments of counts) {
        if (method === 'mbway' && (currency !== 'EUR' || installments !== SINGLE_PAYMENT)) continue; // EUR only, always one payment
        if ((method === 'pix') !== (currency === 'BRL')) continue; // Pix is the only way to be paid in BRL, and BRL is the only currency Pix has
        if (method === 'pix' && installments !== SINGLE_PAYMENT) continue; // always one payment
        const rule = resolveRule(rules, { method, currency, installments });
        const rate = rule ?? FALLBACK_FEE_RATES[currency];
        out.push({
          method,
          currency,
          installments,
          percentBps: rate.percentBps,
          fixedAmount: rate.fixedAmount,
          source: rule ? rule.scope : 'fallback',
          rule,
        });
      }
  return out;
}

/** "2.9 %" / "5 %" / "1.25 %": basis points as a percentage, no trailing zeros. */
export const formatPercentBps = (bps: number): string => `${Number((bps / 100).toFixed(2))} %`;

// ── what a merchant may see of its own pricing ──────────────────────────────
/** One line of a merchant's price list. No rule ids, no scope: only what is charged. */
export const PricingRowSchema = z.object({
  method: z.enum(PAYMENT_METHODS),
  currency: z.enum(CURRENCIES),
  installments: z.number().int().min(1).max(FEE_LIMITS.maxInstallments),
  percentBps: PercentBpsSchema,
  fixedAmount: FixedAmountSchema,
});
export type PricingRowDto = z.infer<typeof PricingRowSchema>;
export const PricingSchema = z.object({ data: z.array(PricingRowSchema) });
export type PricingDto = z.infer<typeof PricingSchema>;
