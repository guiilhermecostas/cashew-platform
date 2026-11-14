import { describe, expect, it } from 'vitest';
import { FX_RATE_SCALE, formatRate, formatWithdrawalAmount, parseRate, quoteWithdrawal } from '@cashew/shared';

const terms = { feeUsd: 500, minUsd: 10_000, minEur: 10_000, eurUsdRatePpm: 1_085_000 as number | null };

describe('quoteWithdrawal: the fee is deducted from the amount asked for', () => {
  it('US$100.00 asked → US$5.00 fee → 95.00 USDT, and the whole US$100.00 leaves the balance', () => {
    expect(quoteWithdrawal({ amount: 10_000, currency: 'USD', terms })).toEqual({
      ok: true,
      amount: 10_000,
      currency: 'USD',
      grossUsd: 10_000,
      feeUsd: 500,
      usdtAmount: 9_500,
      ratePpm: FX_RATE_SCALE,
    });
  });

  it('EUR is converted at the staff rate first, then the US$ fee comes off; the rate used is returned', () => {
    // €100.00 × 1.085 = US$108.50 − US$5.00 = 103.50 USDT
    expect(quoteWithdrawal({ amount: 10_000, currency: 'EUR', terms })).toMatchObject({
      ok: true,
      grossUsd: 10_850,
      usdtAmount: 10_350,
      ratePpm: 1_085_000,
    });
    // half a cent rounds up: €100.01 × 1.085 = 108.51085 → 10 851 cents
    expect(quoteWithdrawal({ amount: 10_001, currency: 'EUR', terms })).toMatchObject({ grossUsd: 10_851 });
    expect(quoteWithdrawal({ amount: 10_000, currency: 'EUR', terms: { ...terms, eurUsdRatePpm: 1_000_005 } })).toMatchObject({
      grossUsd: 10_000,
    }); // 100.0005 → 10 000.05 cents
    expect(quoteWithdrawal({ amount: 10_000, currency: 'EUR', terms: { ...terms, eurUsdRatePpm: 1_000_050 } })).toMatchObject({
      grossUsd: 10_001,
    }); // .5 → up
  });

  it('the minimum is checked in the balance’s OWN currency, on the amount asked for, before the conversion and the fee', () => {
    for (const [currency, min] of [
      ['USD', 'minUsd'],
      ['EUR', 'minEur'],
    ] as const) {
      expect(quoteWithdrawal({ amount: 9_999, currency, terms }), `${currency} below`).toEqual({
        ok: false,
        reason: 'below_minimum',
        minimum: 10_000,
      });
      expect(quoteWithdrawal({ amount: 10_000, currency, terms }).ok, `${currency} at`).toBe(true);
      expect(quoteWithdrawal({ amount: 10_001, currency, terms }).ok, `${currency} above`).toBe(true);
      // each currency has its own minimum
      const t = { ...terms, [min]: 25_000 };
      expect(quoteWithdrawal({ amount: 24_999, currency, terms: t })).toEqual({ ok: false, reason: 'below_minimum', minimum: 25_000 });
    }
    // €100.00 passes even if it converts to less than US$100 (the minimum is not about the converted value)
    expect(quoteWithdrawal({ amount: 10_000, currency: 'EUR', terms: { ...terms, eurUsdRatePpm: 900_000 } })).toMatchObject({
      ok: true,
      grossUsd: 9_000,
      usdtAmount: 8_500,
    });
    // and a below-minimum EUR amount is refused as such even when no rate is set
    expect(quoteWithdrawal({ amount: 5_000, currency: 'EUR', terms: { ...terms, eurUsdRatePpm: null } })).toMatchObject({
      reason: 'below_minimum',
    });
  });

  it('never guesses a rate: EUR without one is refused; USD never needs one', () => {
    expect(quoteWithdrawal({ amount: 10_000, currency: 'EUR', terms: { ...terms, eurUsdRatePpm: null } })).toEqual({
      ok: false,
      reason: 'rate_unavailable',
    });
    expect(quoteWithdrawal({ amount: 10_000, currency: 'USD', terms: { ...terms, eurUsdRatePpm: null } }).ok).toBe(true);
  });

  it('a fee that eats everything is refused; a zero fee sends the whole amount', () => {
    const t = { ...terms, minUsd: 100, minEur: 100 };
    expect(quoteWithdrawal({ amount: 500, currency: 'USD', terms: t })).toEqual({ ok: false, reason: 'fee_exceeds_amount' });
    expect(quoteWithdrawal({ amount: 501, currency: 'USD', terms: t })).toMatchObject({ ok: true, usdtAmount: 1 });
    expect(quoteWithdrawal({ amount: 10_000, currency: 'USD', terms: { ...terms, feeUsd: 0 } })).toMatchObject({
      ok: true,
      usdtAmount: 10_000,
    });
  });

  it('large amounts stay exact (BigInt): 99,999,999.99 EUR × 1.085', () => {
    const q = quoteWithdrawal({ amount: 99_999_999_99, currency: 'EUR', terms });
    expect(q).toMatchObject({ ok: true, grossUsd: 10_849_999_999 });
    if (q.ok) expect(q.usdtAmount).toBe(q.grossUsd - 500);
  });
});

describe('rates and amounts as text', () => {
  it('formats and parses the exchange rate without losing precision', () => {
    expect(formatRate(1_085_000)).toBe('1.0850');
    expect(formatRate(FX_RATE_SCALE)).toBe('1.0000');
    expect(parseRate('1.085')).toBe(1_085_000);
    expect(parseRate('1,085')).toBe(1_085_000);
    expect(parseRate('0.123456')).toBe(123_456);
    for (const bad of ['', 'abc', '1.1234567', '-1', '100.5', '1..2', '1e3']) expect(parseRate(bad), bad).toBeNull();
  });

  it('writes a withdrawal amount the way the messages do', () => {
    expect(formatWithdrawalAmount(10_000, 'USD')).toBe('US$100.00');
    expect(formatWithdrawalAmount(10_000, 'EUR')).toBe('€100.00');
    expect(formatWithdrawalAmount(123_456_789, 'USD')).toBe('US$1,234,567.89');
  });
});
