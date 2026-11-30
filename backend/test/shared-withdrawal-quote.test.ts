import { describe, expect, it } from 'vitest';
import {
  CURRENCIES,
  CURRENCY_META,
  FALLBACK_FEE_RATES,
  FX_RATE_SCALE,
  WITHDRAWAL_MIN_FIELD,
  WITHDRAWAL_RATE_FIELD,
  WITHDRAWAL_SYMBOL,
  formatMoney,
  formatRate,
  formatWithdrawalAmount,
  isConvertedForWithdrawal,
  parseRate,
  quoteWithdrawal,
  withdrawalMinimum,
  withdrawalRatePpm,
} from '@cashew/shared';

const terms = {
  feeUsd: 500,
  minUsd: 10_000,
  minEur: 10_000,
  minBrl: 10_000,
  eurUsdRatePpm: 1_085_000 as number | null,
  brlUsdRatePpm: 180_000 as number | null,
};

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
      ['BRL', 'minBrl'],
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

  it('BRL is converted at ITS rate (not the euro one), then the US$ fee comes off', () => {
    // R$100.00 × 0.18 = US$18.00 − US$5.00 = 13.00 USDT
    expect(quoteWithdrawal({ amount: 10_000, currency: 'BRL', terms })).toEqual({
      ok: true,
      amount: 10_000,
      currency: 'BRL',
      grossUsd: 1_800,
      feeUsd: 500,
      usdtAmount: 1_300,
      ratePpm: 180_000,
    });
    // the euro rate changing never moves a BRL quote, and the BRL rate never moves a EUR one
    expect(quoteWithdrawal({ amount: 10_000, currency: 'BRL', terms: { ...terms, eurUsdRatePpm: 2_000_000 } })).toMatchObject({
      grossUsd: 1_800,
    });
    expect(quoteWithdrawal({ amount: 10_000, currency: 'EUR', terms: { ...terms, brlUsdRatePpm: 900_000 } })).toMatchObject({
      grossUsd: 10_850,
    });
  });

  it('BRL never borrows the EUR terms: its own minimum and its own missing rate decide', () => {
    // the EUR minimum is tiny, the BRL one is not: R$250.00 is below it even though €250.00 would pass
    const t = { ...terms, minEur: 100, minBrl: 25_000 };
    expect(quoteWithdrawal({ amount: 24_999, currency: 'BRL', terms: t })).toEqual({ ok: false, reason: 'below_minimum', minimum: 25_000 });
    expect(quoteWithdrawal({ amount: 24_999, currency: 'EUR', terms: t }).ok).toBe(true);
    // a euro rate does not make BRL withdrawable
    expect(quoteWithdrawal({ amount: 10_000, currency: 'BRL', terms: { ...terms, brlUsdRatePpm: null } })).toEqual({
      ok: false,
      reason: 'rate_unavailable',
    });
    // and the BRL rate does not make EUR withdrawable
    expect(quoteWithdrawal({ amount: 10_000, currency: 'EUR', terms: { ...terms, eurUsdRatePpm: null } })).toEqual({
      ok: false,
      reason: 'rate_unavailable',
    });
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
    expect(formatWithdrawalAmount(10_000, 'BRL')).toBe('R$100.00');
    expect(formatWithdrawalAmount(123_456_789, 'USD')).toBe('US$1,234,567.89');
  });
});

describe('every currency is complete (a new one fails here until nothing is missing)', () => {
  it.each(CURRENCIES)('%s has its metadata, fallback fee, withdrawal terms and symbol', (currency) => {
    expect(CURRENCY_META[currency]).toMatchObject({
      symbol: expect.any(String),
      name: expect.any(String),
      decimals: 2,
      locale: expect.any(String),
    });
    expect(FALLBACK_FEE_RATES[currency].percentBps).toBeGreaterThanOrEqual(0);
    expect(WITHDRAWAL_SYMBOL[currency].length).toBeGreaterThan(0);
    expect(Object.keys(WITHDRAWAL_MIN_FIELD)).toContain(currency);
    expect(Object.keys(WITHDRAWAL_RATE_FIELD)).toContain(currency);
    // the minimum and the rate are read from the field that belongs to THIS currency
    const probe = { minUsd: 1, minEur: 2, minBrl: 3, eurUsdRatePpm: 11, brlUsdRatePpm: 22 };
    const expectedMin = { USD: 1, EUR: 2, BRL: 3 }[currency];
    expect(withdrawalMinimum(probe, currency)).toBe(expectedMin);
    const expectedRate = { USD: FX_RATE_SCALE, EUR: 11, BRL: 22 }[currency];
    expect(withdrawalRatePpm(probe, currency)).toBe(expectedRate);
    expect(isConvertedForWithdrawal(currency)).toBe(currency !== 'USD');
    // it formats as money in that currency, in English
    expect(formatMoney(123_456, currency)).toContain('1,234.56');
  });

  it('two currencies never share a minimum field or a rate field', () => {
    const mins = Object.values(WITHDRAWAL_MIN_FIELD);
    expect(new Set(mins).size).toBe(mins.length);
    const rates = Object.values(WITHDRAWAL_RATE_FIELD).filter((f) => f !== null);
    expect(new Set(rates).size).toBe(rates.length);
  });
});
