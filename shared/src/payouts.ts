import { z } from 'zod';
import { IsoDate } from './common.js';
import type { Currency } from './currency.js';

/**
 * Withdrawals (payouts) are paid in USDT (ADR-0017). A balance in USD converts 1:1 (1 USD = 1 USDT); a balance in EUR or BRL converts with the
 * EUR→USD or BRL→USD rate that staff set. A flat fee in US dollars is DEDUCTED from what is withdrawn: asking for US$100.00 with a US$5.00 fee takes US$100.00 from
 * the balance and sends 95.00 USDT. All amounts are integers in minor units (cents); USDT is counted in cents too (0.01 USDT).
 *
 * `quoteWithdrawal` is the ONLY place this arithmetic lives: the API uses it to create a withdrawal, the web app to preview one, the staff console
 * to show one. It is pure, so those three can never disagree.
 */

/** The exchange rate is an integer number of millionths: 1.085 USD per EUR is 1_085_000 (and 0.18 USD per BRL is 180_000). */
export const FX_RATE_SCALE = 1_000_000;
/** What a rate may be, as a sanity bound for the staff setting (0.10 – 10.00 USD per EUR). */
export const FX_RATE_MIN_PPM = 100_000;
export const FX_RATE_MAX_PPM = 10_000_000;
/** What a BRL→USD rate may be (0.01 – 10.00 USD per BRL): the real is worth far less than a dollar, so the lower bound is lower. */
export const BRL_RATE_MIN_PPM = 10_000;
export const BRL_RATE_MAX_PPM = FX_RATE_MAX_PPM;

export const PAYOUT_FEE_DEFAULT_USD = 500; // US$5.00 per withdrawal, until staff change it for the platform or for a merchant
export const PAYOUT_FEE_MAX_USD = 100_000; // US$1,000.00: a sanity bound for the staff setting
/** The smallest withdrawal, in the balance's OWN currency (minor units), checked on the amount asked for, before any conversion or fee: US$100.00 / €100.00. */
export const PAYOUT_MIN_DEFAULT = 10_000;
export const PAYOUT_MIN_MAX = 1_000_000; // a sanity bound for the staff setting

/** Limits of the USD value of a withdrawal (US cents): one withdrawal, and everything requested in a rolling 24 hours (pending ones count). */
export const PAYOUT_MAX_DEFAULT_USD = 5_000_000; // US$50,000.00
export const PAYOUT_DAILY_MAX_DEFAULT_USD = 10_000_000; // US$100,000.00
export const PAYOUT_LIMIT_BOUNDS = { min: 100, max: 1_000_000_000 } as const;
/** Anti-takeover pauses, in hours (0 = off). */
export const WALLET_COOLOFF_DEFAULT_HOURS = 24;
export const SECURITY_PAUSE_DEFAULT_HOURS = 24;
export const PAUSE_MAX_HOURS = 720;

/** What a withdrawal costs and needs, for ONE merchant right now. */
export const WithdrawalTermsSchema = z.object({
  /** The flat fee in US cents: the merchant's own if staff set one, else the platform's. */
  feeUsd: z.number().int().min(0),
  /** The smallest withdrawal of a USD balance, in US cents (the amount asked for). */
  minUsd: z.number().int().min(0),
  /** The smallest withdrawal of a EUR balance, in euro cents (the amount asked for, before conversion). */
  minEur: z.number().int().min(0),
  /** The smallest withdrawal of a BRL balance, in centavos (the amount asked for, before conversion). */
  minBrl: z.number().int().min(0),
  /** USD per 1 EUR in millionths; null = staff have not set a rate yet (EUR balances cannot be withdrawn). */
  eurUsdRatePpm: z.number().int().nullable(),
  /** USD per 1 BRL in millionths; null = staff have not set a rate yet (BRL balances cannot be withdrawn). */
  brlUsdRatePpm: z.number().int().nullable(),
  rateUpdatedAt: IsoDate.nullable(),
  /** The largest single withdrawal and the most that can be requested in a rolling 24 hours, in US cents of the USD value (the merchant's own or the platform's). */
  maxWithdrawalUsd: z.number().int(),
  maxDailyUsd: z.number().int(),
  /** A wallet cannot receive a live withdrawal until this many hours after it was approved (0 = no wait). */
  walletCooloffHours: z.number().int(),
  /** Live withdrawals are paused until this instant because the password or the two-factor authentication changed recently; null = not paused. */
  pausedUntil: IsoDate.nullable(),
});
export type WithdrawalTerms = z.infer<typeof WithdrawalTermsSchema>;

export type WithdrawalQuote =
  | {
      ok: true;
      /** What leaves the balance (the amount asked for), in the balance's own minor units. */
      amount: number;
      currency: Currency;
      /** The same value in US cents (1:1 for USD, converted for EUR and BRL). */
      grossUsd: number;
      /** The flat fee in US cents. */
      feeUsd: number;
      /** What is sent, in USDT cents: grossUsd − feeUsd. */
      usdtAmount: number;
      /** The rate used (millionths; 1_000_000 for USD). */
      ratePpm: number;
    }
  | { ok: false; reason: 'rate_unavailable' | 'fee_exceeds_amount' }
  /** `minimum` is the smallest amount allowed for this balance's currency (minor units), so the message can name it. */
  | { ok: false; reason: 'below_minimum'; minimum: number };

/**
 * Which field of the terms holds what, per currency. A `Record<Currency, …>` makes a new currency a compile error here until its minimum and its rate are
 * decided: no currency can silently inherit another one's terms (BRL would otherwise have been charged with the EUR minimum and rate).
 */
export const WITHDRAWAL_MIN_FIELD = { USD: 'minUsd', EUR: 'minEur', BRL: 'minBrl' } as const satisfies Record<
  Currency,
  keyof WithdrawalTerms
>;
/** `null` = the currency is converted 1:1 (USD). */
export const WITHDRAWAL_RATE_FIELD = { USD: null, EUR: 'eurUsdRatePpm', BRL: 'brlUsdRatePpm' } as const satisfies Record<
  Currency,
  keyof WithdrawalTerms | null
>;
/** How a withdrawal amount is written in messages: `US$100.00`, `€100.00`, `R$100.00`. */
export const WITHDRAWAL_SYMBOL: Record<Currency, string> = { USD: 'US$', EUR: '€', BRL: 'R$' };

/** True when a balance of this currency is converted to USD before it is sent (every currency but USD): its withdrawals carry a frozen exchange rate. */
export const isConvertedForWithdrawal = (currency: Currency): boolean => WITHDRAWAL_RATE_FIELD[currency] !== null;

/** The smallest withdrawal of a balance, in its own minor units. */
export const withdrawalMinimum = (terms: Pick<WithdrawalTerms, 'minUsd' | 'minEur' | 'minBrl'>, currency: Currency): number =>
  terms[WITHDRAWAL_MIN_FIELD[currency]];
/** USD per 1 unit of the balance's currency in millionths (`FX_RATE_SCALE` for USD), or null when staff have not set one. */
export const withdrawalRatePpm = (terms: Pick<WithdrawalTerms, 'eurUsdRatePpm' | 'brlUsdRatePpm'>, currency: Currency): number | null => {
  const field = WITHDRAWAL_RATE_FIELD[currency];
  return field === null ? FX_RATE_SCALE : terms[field];
};

/** Integer arithmetic only (BigInt for the product: a large amount times a rate would not fit a double exactly). Half-cents round up. */
export function quoteWithdrawal(input: {
  amount: number;
  currency: Currency;
  terms: Pick<WithdrawalTerms, 'feeUsd' | 'minUsd' | 'minEur' | 'minBrl' | 'eurUsdRatePpm' | 'brlUsdRatePpm'>;
}): WithdrawalQuote {
  const { amount, currency, terms } = input;
  // The minimum is in the balance's own currency and is checked first: on the amount asked for, before any conversion or fee.
  const minimum = withdrawalMinimum(terms, currency);
  if (amount < minimum) return { ok: false, reason: 'below_minimum', minimum };
  const ratePpm = withdrawalRatePpm(terms, currency);
  if (ratePpm === null || !Number.isInteger(ratePpm) || ratePpm <= 0) return { ok: false, reason: 'rate_unavailable' };
  const grossUsd = Number((BigInt(amount) * BigInt(ratePpm) + BigInt(FX_RATE_SCALE / 2)) / BigInt(FX_RATE_SCALE));
  const usdtAmount = grossUsd - terms.feeUsd;
  if (usdtAmount < 1) return { ok: false, reason: 'fee_exceeds_amount' };
  return { ok: true, amount, currency, grossUsd, feeUsd: terms.feeUsd, usdtAmount, ratePpm };
}

/** 1_085_000 → "1.0850". Shown next to a converted withdrawal, and returned by the API as a string so no precision is lost. */
export const formatRate = (ratePpm: number): string => (ratePpm / FX_RATE_SCALE).toFixed(4);
/** "1.085" or "1,085" → 1_085_000, or null when it is not a number with at most 6 decimals. */
export function parseRate(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d{1,6})?$/.test(t)) return null;
  const [int, frac = ''] = t.split('.');
  return Number(int) * FX_RATE_SCALE + Number(frac.padEnd(6, '0'));
}

/** "US$100.00" / "€100.00" / "R$100.00": how a minimum (or any withdrawal amount) is written in messages. */
export function formatWithdrawalAmount(minor: number, currency: Currency): string {
  const n = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100);
  return `${WITHDRAWAL_SYMBOL[currency]}${n}`;
}
