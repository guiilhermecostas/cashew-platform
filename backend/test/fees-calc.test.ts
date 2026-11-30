import { describe, expect, it } from 'vitest';
import {
  CURRENCIES,
  FALLBACK_FEE_RATES,
  FEE_LIMITS,
  SUPPORTED_PAYMENT_METHODS,
  computeFee,
  effectiveSchedule,
  formatPercentBps,
  resolveRule,
  ruleMatches,
  type FeeQuery,
  type ResolvableRule,
} from '@cashew/shared';

/** The arithmetic with exact big integers: the reference the fast version must agree with. */
const reference = (amount: number, bps: number, fixed: number) => {
  const percent = (BigInt(amount) * BigInt(bps) + 5_000n) / 10_000n;
  const fee = percent + BigInt(fixed);
  return fee > BigInt(amount) ? amount : Number(fee);
};

describe('computeFee: percentage first (rounded half up), then the fixed part, never more than the amount', () => {
  it('5% + 1.00 on 100.00 → fee 6.00, net 94.00 (the same in any currency: minor units)', () => {
    const rate = { percentBps: 500, fixedAmount: 100 };
    expect(computeFee(10_000, rate)).toEqual({ fee: 600, net: 9_400 }); // USD 100.00 → 6.00 / 94.00
    expect(computeFee(10_000, rate)).toEqual({ fee: 600, net: 9_400 }); // EUR 100.00 → 6.00 / 94.00
    // The two steps, spelled out: 5% of 10 000 = 500, then + 100.
    expect(Math.floor((10_000 * 500 + 5_000) / 10_000)).toBe(500);
  });

  it('the built-in rates still give the numbers of the old constants', () => {
    expect(computeFee(10_000, FALLBACK_FEE_RATES.USD).fee).toBe(320);
    expect(computeFee(10_000, FALLBACK_FEE_RATES.EUR).fee).toBe(175);
    expect(computeFee(100, FALLBACK_FEE_RATES.EUR).fee).toBe(27);
    expect(computeFee(50, FALLBACK_FEE_RATES.USD).fee).toBe(31);
    expect(computeFee(1_050, FALLBACK_FEE_RATES.EUR).fee).toBe(41);
  });

  it('rounds the percentage half up, at exactly .5 and either side of it', () => {
    const r = (amount: number) => computeFee(amount, { percentBps: 500, fixedAmount: 0 }).fee; // 5%
    expect(r(9)).toBe(0); // 0.45 → 0
    expect(r(10)).toBe(1); // 0.50 → 1 (half up)
    expect(r(11)).toBe(1); // 0.55 → 1
    expect(r(29)).toBe(1); // 1.45 → 1
    expect(r(30)).toBe(2); // 1.50 → 2
    expect(r(31)).toBe(2); // 1.55 → 2
    const half = (amount: number) => computeFee(amount, { percentBps: 1, fixedAmount: 0 }).fee; // 0.01%
    expect(half(5_000)).toBe(1); // 0.5 → 1
    expect(half(4_999)).toBe(0); // 0.4999 → 0
  });

  it('zero percent charges only the fixed part, zero fixed only the percentage, both zero nothing', () => {
    expect(computeFee(10_000, { percentBps: 0, fixedAmount: 100 })).toEqual({ fee: 100, net: 9_900 });
    expect(computeFee(10_000, { percentBps: 500, fixedAmount: 0 })).toEqual({ fee: 500, net: 9_500 });
    expect(computeFee(10_000, { percentBps: 0, fixedAmount: 0 })).toEqual({ fee: 0, net: 10_000 });
  });

  it('never charges more than the payment: a tiny payment ends at net 0, never negative', () => {
    expect(computeFee(20, { percentBps: 290, fixedAmount: 30 })).toEqual({ fee: 20, net: 0 });
    expect(computeFee(1, { percentBps: 0, fixedAmount: FEE_LIMITS.maxFixedAmount })).toEqual({ fee: 1, net: 0 });
    expect(computeFee(0, { percentBps: 500, fixedAmount: 100 })).toEqual({ fee: 0, net: 0 });
  });

  it('is exact for very large amounts (checked against big integers) and at the limits of a rate', () => {
    expect(computeFee(99_999_999, { percentBps: 5_000, fixedAmount: 100_000 }).fee).toBe(reference(99_999_999, 5_000, 100_000));
    expect(computeFee(FEE_LIMITS.maxAmount, { percentBps: 5_000, fixedAmount: 0 }).fee).toBe(reference(FEE_LIMITS.maxAmount, 5_000, 0));
    // 50.00 % of an odd amount: half up.
    expect(computeFee(99_999_999, { percentBps: 5_000, fixedAmount: 0 }).fee).toBe(50_000_000);
  });

  it('agrees with the big-integer reference on 5 000 pseudo-random payments and rates', () => {
    let seed = 20_261_113;
    const next = (max: number) => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return seed % (max + 1);
    };
    for (let i = 0; i < 5_000; i++) {
      const amount = next(i % 2 ? 100_000 : 99_999_999);
      const rate = { percentBps: next(FEE_LIMITS.maxPercentBps), fixedAmount: next(FEE_LIMITS.maxFixedAmount) };
      const { fee, net } = computeFee(amount, rate);
      expect(fee, `${amount} ${JSON.stringify(rate)}`).toBe(reference(amount, rate.percentBps, rate.fixedAmount));
      expect(fee + net).toBe(amount);
      expect(Number.isInteger(fee) && fee >= 0 && net >= 0).toBe(true);
    }
  });

  it('refuses nonsense instead of computing it', () => {
    const ok = { percentBps: 100, fixedAmount: 0 };
    for (const amount of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, FEE_LIMITS.maxAmount + 1, Number.MAX_SAFE_INTEGER + 2])
      expect(() => computeFee(amount, ok), String(amount)).toThrow(RangeError);
    for (const percentBps of [-1, 0.5, 5_001, Number.NaN])
      expect(() => computeFee(100, { percentBps, fixedAmount: 0 }), String(percentBps)).toThrow(RangeError);
    for (const fixedAmount of [-1, 0.5, 100_001, Number.NaN])
      expect(() => computeFee(100, { percentBps: 0, fixedAmount }), String(fixedAmount)).toThrow(RangeError);
  });
});

const rule = (over: Partial<ResolvableRule> & { id?: string }): ResolvableRule & { id: string } => ({
  id: over.id ?? 'r',
  scope: 'default',
  method: '*',
  currency: '*',
  installments: 0,
  percentBps: 100,
  fixedAmount: 0,
  ...over,
});
const q = (over: Partial<FeeQuery> = {}): FeeQuery => ({ method: 'card', currency: 'USD', installments: 1, ...over });

describe('which rule applies', () => {
  it('a rule matches on method, currency and installments, each either exact or "any"', () => {
    expect(ruleMatches({ method: '*', currency: '*', installments: 0 }, q())).toBe(true);
    expect(ruleMatches({ method: 'card', currency: 'USD', installments: 1 }, q())).toBe(true);
    expect(ruleMatches({ method: 'apple_pay', currency: '*', installments: 0 }, q())).toBe(false);
    expect(ruleMatches({ method: '*', currency: 'EUR', installments: 0 }, q())).toBe(false);
    expect(ruleMatches({ method: '*', currency: '*', installments: 3 }, q())).toBe(false);
    expect(ruleMatches({ method: '*', currency: '*', installments: 3 }, q({ installments: 3 }))).toBe(true);
  });

  it('nothing matches → null (the caller falls back to the built-in rate)', () => {
    expect(resolveRule([], q())).toBeNull();
    expect(resolveRule([rule({ currency: 'EUR' })], q())).toBeNull();
  });

  it('a merchant rule beats a platform rule, even a far more specific one', () => {
    const merchantBroad = rule({ id: 'm', scope: 'merchant', percentBps: 500 });
    const defaultExact = rule({ id: 'd', scope: 'default', method: 'card', currency: 'USD', installments: 1, percentBps: 290 });
    expect(resolveRule([defaultExact, merchantBroad], q())?.id).toBe('m');
    expect(resolveRule([merchantBroad, defaultExact], q())?.id).toBe('m'); // order of the list never matters
  });

  it('inside one scope: installments, then method, then currency ("exact" beats "any")', () => {
    const byInstallments = rule({ id: 'inst', installments: 3 });
    const byMethod = rule({ id: 'method', method: 'card' });
    const byCurrency = rule({ id: 'cur', currency: 'USD' });
    const query = q({ installments: 3 });
    expect(resolveRule([byCurrency, byMethod, byInstallments], query)?.id).toBe('inst');
    expect(resolveRule([byCurrency, byMethod], query)?.id).toBe('method');
    expect(resolveRule([byCurrency], query)?.id).toBe('cur');
    // …and when installments do not match, the next criterion decides.
    expect(resolveRule([byInstallments, byMethod, byCurrency], q({ installments: 1 }))?.id).toBe('method');
  });

  it('is exactly a lexicographic comparison of (scope, installments, method, currency): every pair of specificities, brute force', () => {
    const bools = [false, true];
    const specs = bools.flatMap((scope) =>
      bools.flatMap((inst) => bools.flatMap((method) => bools.map((cur) => ({ scope, inst, method, cur })))),
    );
    const toRule = (s: (typeof specs)[number], id: string) =>
      rule({
        id,
        scope: s.scope ? 'merchant' : 'default',
        installments: s.inst ? 3 : 0,
        method: s.method ? 'card' : '*',
        currency: s.cur ? 'USD' : '*',
      });
    const key = (s: (typeof specs)[number]) => [s.scope, s.inst, s.method, s.cur].map(Number).join('');
    for (const a of specs)
      for (const b of specs) {
        if (key(a) === key(b)) continue;
        const winner = resolveRule([toRule(a, 'a'), toRule(b, 'b')], q({ installments: 3 }))!.id;
        expect(winner, `${key(a)} vs ${key(b)}`).toBe(key(a) > key(b) ? 'a' : 'b'); // fixed-width digit strings compare like the tuples
      }
  });
});

/** The currencies a card can be charged in: every one but BRL, which is Pix only. */
const CARD_CURRENCIES = CURRENCIES.filter((c) => c !== 'BRL');

describe('the effective schedule', () => {
  it('with no rules at all, every row is the built-in rate and says so', () => {
    const rows = effectiveSchedule([]);
    // the card family exists in the currencies cards can be charged in (not BRL); + the MB WAY row (EUR only) + the Pix row (BRL only)
    expect(rows).toHaveLength(CARD_CURRENCIES.length * SUPPORTED_PAYMENT_METHODS.length + 2);
    expect(rows.filter((r) => r.currency === 'BRL').map((r) => r.method)).toEqual(['pix']); // BRL is only ever paid with Pix
    expect(rows.filter((r) => r.method === 'pix').map((r) => r.currency)).toEqual(['BRL']); // and Pix only ever in BRL
    for (const r of rows) {
      expect(r.source).toBe('fallback');
      expect(r).toMatchObject({ installments: 1, ...FALLBACK_FEE_RATES[r.currency] });
      expect(r.rule).toBeNull();
    }
  });

  it('shows each currency × method with the rule behind it, and adds a row per installment count that a rule names', () => {
    const rules = [
      rule({ id: 'dUSD', currency: 'USD', percentBps: 290, fixedAmount: 30 }),
      rule({ id: 'dEUR', currency: 'EUR', percentBps: 150, fixedAmount: 25 }),
      rule({ id: 'mCard', scope: 'merchant', method: 'card', currency: 'USD', percentBps: 500, fixedAmount: 100 }),
      rule({ id: 'm3', scope: 'merchant', method: 'card', currency: 'USD', installments: 3, percentBps: 700 }),
    ];
    const rows = effectiveSchedule(rules);
    const find = (currency: string, method: string, installments = 1) =>
      rows.find((r) => r.currency === currency && r.method === method && r.installments === installments)!;
    expect(find('USD', 'card')).toMatchObject({ percentBps: 500, fixedAmount: 100, source: 'merchant' });
    expect(find('USD', 'apple_pay')).toMatchObject({ percentBps: 290, fixedAmount: 30, source: 'default' });
    expect(find('EUR', 'card')).toMatchObject({ percentBps: 150, fixedAmount: 25, source: 'default' });
    expect(find('USD', 'card', 3)).toMatchObject({ percentBps: 700, source: 'merchant' });
    expect(find('USD', 'google_pay', 3)).toMatchObject({ percentBps: 290, source: 'default' }); // 3 instalments not priced: the broad rule
    expect(rows.filter((r) => r.installments === 3)).toHaveLength(CARD_CURRENCIES.length * SUPPORTED_PAYMENT_METHODS.length);
  });

  it('a method a rule names appears even when it is not processed yet', () => {
    const rows = effectiveSchedule([rule({ method: 'sepa_debit', currency: 'EUR', percentBps: 80 })]);
    expect(rows.some((r) => r.method === 'sepa_debit' && r.currency === 'EUR' && r.percentBps === 80)).toBe(true);
  });
});

describe('formatPercentBps', () => {
  it('prints a percentage without trailing zeros', () => {
    expect(formatPercentBps(500)).toBe('5 %');
    expect(formatPercentBps(290)).toBe('2.9 %');
    expect(formatPercentBps(125)).toBe('1.25 %');
    expect(formatPercentBps(0)).toBe('0 %');
    expect(formatPercentBps(5_000)).toBe('50 %');
  });
});
