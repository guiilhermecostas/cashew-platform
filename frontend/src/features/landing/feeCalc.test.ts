import { describe, expect, it } from 'vitest';
import { FALLBACK_FEE_RATES, computeFee } from '@cashew/shared';
import { CALC_MAX_AMOUNT, CALC_METHODS, calculate, parseTypedAmount } from './feeCalc';

describe("the landing calculator uses the platform's own numbers", () => {
  it('every tab is a currency the platform really has a default rate for, and the rate IS the platform constant', () => {
    expect(CALC_METHODS.map((m) => m.id)).toEqual(['pix', 'card_usd', 'card_eur', 'mbway']);
    for (const m of CALC_METHODS) expect(m.rate).toBe(FALLBACK_FEE_RATES[m.currency]);
    // Pix is the only BRL tab, MB WAY is EUR only
    expect(CALC_METHODS.filter((m) => m.currency === 'BRL').map((m) => m.id)).toEqual(['pix']);
    expect(CALC_METHODS.find((m) => m.id === 'mbway')!.currency).toBe('EUR');
  });

  it('computes exactly like the API: the same function, so a price can never differ between the page and the invoice', () => {
    for (const m of CALC_METHODS) {
      for (const amount of [0, 1, 50, 9_999, 60_000, 12_345_678]) {
        const { fee, net } = computeFee(amount, m.rate);
        expect(calculate(m, amount)).toMatchObject({ amount, fee, net });
      }
    }
    const pix = CALC_METHODS[0]!;
    expect(calculate(pix, 60_000)).toEqual({ amount: 60_000, fee: 1_194, net: 58_806, effectivePercent: 1.99 });
    const usd = CALC_METHODS[1]!;
    expect(calculate(usd, 10_000)).toEqual({ amount: 10_000, fee: 320, net: 9_680, effectivePercent: 3.2 }); // 2.9% + $0.30
  });

  it('never throws and never shows money out of thin air: an amount that is not valid counts as zero', () => {
    const m = CALC_METHODS[0]!;
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, CALC_MAX_AMOUNT + 1]) {
      expect(calculate(m, bad)).toEqual({ amount: 0, fee: 0, net: 0, effectivePercent: 0 });
    }
    expect(calculate(m, 10).net).toBeGreaterThanOrEqual(0); // a tiny payment cannot make the merchant owe money
  });
});

describe('parseTypedAmount: what people type', () => {
  it.each([
    ['600', 60_000],
    ['600,00', 60_000],
    ['600.00', 60_000],
    ['1.234,56', 123_456],
    ['1,234.56', 123_456],
    ['1.234', 123_400], // one mark and exactly three digits: thousands
    ['1,234', 123_400],
    ['1.234.567', 123_456_700],
    ['0,5', 50],
    ['  25,5  ', 2_550],
    [',5', 50],
  ])('%s → %s', (typed, minor) => expect(parseTypedAmount(typed)).toBe(minor));

  it.each(['', '   ', 'abc', '12a', '-5', '1e3', '1,2,3x', '600,5555', '1.2345', '99999999999999'])('refuses %j', (typed) =>
    expect(parseTypedAmount(typed)).toBeNull(),
  );
});
