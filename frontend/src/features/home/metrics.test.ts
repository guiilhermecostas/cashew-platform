import type { OverviewCurrencyDto, OverviewDto } from '@cashew/shared';
import { countLabel, defaultCurrency, formatSuccessRate, isOverviewEmpty, methodRows, percentChange, trimZeros } from './metrics';

const cur = (currency: 'USD' | 'EUR', over: Partial<OverviewCurrencyDto> = {}): OverviewCurrencyDto => ({
  currency,
  gross: 0,
  net: 0,
  fees: 0,
  succeededCount: 0,
  failedCount: 0,
  successRate: 0,
  previousGross: 0,
  series: [],
  refunded: { count: 0, amount: 0 },
  methods: [],
  cardBrands: [],
  ...over,
});
const ov = (c: OverviewCurrencyDto[], recent: OverviewDto['recent'] = []): OverviewDto => ({
  mode: 'test',
  days: 30,
  currencies: c,
  recent,
});

describe('home metrics', () => {
  it('percentChange', () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(50, 100)).toBe(-50);
    expect(percentChange(10, 0)).toBeNull();
  });
  it('detects an empty account', () => {
    expect(isOverviewEmpty(ov([cur('USD'), cur('EUR')]))).toBe(true);
    expect(isOverviewEmpty(ov([cur('USD', { succeededCount: 1, gross: 100 }), cur('EUR')]))).toBe(false);
  });
  it('defaults to the currency that has data', () => {
    expect(defaultCurrency(ov([cur('USD'), cur('EUR', { succeededCount: 2, gross: 500 })]))).toBe('EUR');
    expect(defaultCurrency(ov([cur('USD'), cur('EUR')]))).toBe('USD');
  });
  it('formats success rate', () => {
    expect(formatSuccessRate(cur('USD'))).toBe('—');
    expect(formatSuccessRate(cur('USD', { successRate: 0.9667, succeededCount: 29, failedCount: 1 }))).toBe('96.7%');
  });
  it('trims .00 from axis labels', () => {
    expect(trimZeros('$1,200.00')).toBe('$1,200');
    expect(trimZeros('$2.50')).toBe('$2.50');
    expect(trimZeros('$12.5K')).toBe('$12.5K');
  });
  it('builds one row per card network and wallet: zero-filled, most used first, legacy methods ignored', () => {
    expect(methodRows(undefined).map((m) => m.key)).toEqual(['visa', 'mastercard', 'apple_pay', 'google_pay']);
    expect(methodRows(undefined).every((r) => r.total === 0 && r.approved === 0 && r.successRate === 0)).toBe(true);
    const stats = (total: number, approved: number) => ({
      total,
      approved,
      successRate: total ? approved / total : 0,
      amount: approved * 100,
      series: [approved],
    });
    const rows = methodRows(
      cur('USD', {
        methods: [
          { method: 'card', ...stats(20, 18) }, // the combined card row is NOT shown: the networks are
          { method: 'google_pay', ...stats(5, 5) },
          { method: 'ideal', ...stats(2, 2) },
          { method: 'bank_transfer', ...stats(9, 9) },
        ],
        cardBrands: [
          { brand: 'visa', ...stats(12, 11) },
          { brand: 'mastercard', ...stats(8, 6) },
        ],
      }),
    );
    expect(rows.map((r) => r.key)).toEqual(['visa', 'mastercard', 'google_pay', 'apple_pay']);
    expect(rows[0]).toMatchObject({ key: 'visa', method: 'card', brand: 'visa', total: 12, approved: 11 });
    expect(rows[1]).toMatchObject({ key: 'mastercard', method: 'card', brand: 'mastercard', approved: 6, successRate: 0.75 });
    expect(rows[2]).toMatchObject({ key: 'google_pay', method: 'google_pay', brand: null });
  });

  it('BRL is paid with Pix only: its column is the one Pix row, with its numbers, and nothing for cards or wallets', () => {
    expect(methodRows(undefined, 'BRL').map((m) => m.key)).toEqual(['pix']);
    const rows = methodRows(
      { cardBrands: [], methods: [{ method: 'pix', total: 4, approved: 3, successRate: 0.75, amount: 7_500, series: [0, 1, 2] }] },
      'BRL',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 'pix', method: 'pix', brand: null, total: 4, approved: 3, amount: 7_500 });
    expect(methodRows(undefined, 'EUR').map((m) => m.key)).toEqual(['visa', 'mastercard', 'apple_pay', 'google_pay']);
  });
  it('pluralises counts', () => {
    expect(countLabel(1)).toBe('1 transaction');
    expect(countLabel(0)).toBe('0 transactions');
  });
});
