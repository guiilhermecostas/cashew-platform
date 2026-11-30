import { describe, expect, it } from 'vitest';
import { CURRENCIES, type BalanceDto, type OverviewCurrencyDto, type OverviewDto } from '@cashew/shared';
import { ALWAYS_OFFERED_CURRENCIES, currenciesInUse, offeredCurrencies } from './currencies';

const balance = (currency: BalanceDto['currency'], available = 0, pending = 0): BalanceDto => ({ currency, available, pending });
const overviewOf = (over: Partial<OverviewCurrencyDto> & { currency: OverviewCurrencyDto['currency'] }): OverviewDto => ({
  mode: 'live',
  days: 30,
  recent: [],
  currencies: [
    {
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
    },
  ],
});

describe('which currencies a switch offers', () => {
  it('USD and EUR are always there; BRL is not offered to an account that never had any', () => {
    expect(offeredCurrencies(new Set())).toEqual(['USD', 'EUR']);
    expect(offeredCurrencies(currenciesInUse({ balances: CURRENCIES.map((c) => balance(c)) }))).toEqual(['USD', 'EUR']);
    expect(ALWAYS_OFFERED_CURRENCIES).toEqual(['USD', 'EUR']);
  });

  it('BRL appears once there is BRL money (available or pending) or BRL payments in the window', () => {
    expect(offeredCurrencies(currenciesInUse({ balances: [balance('BRL', 500)] }))).toEqual(['USD', 'EUR', 'BRL']);
    expect(offeredCurrencies(currenciesInUse({ balances: [balance('BRL', 0, 500)] }))).toEqual(['USD', 'EUR', 'BRL']);
    expect(offeredCurrencies(currenciesInUse({ overview: overviewOf({ currency: 'BRL', succeededCount: 1 }) }))).toEqual([
      'USD',
      'EUR',
      'BRL',
    ]);
    expect(offeredCurrencies(currenciesInUse({ overview: overviewOf({ currency: 'BRL', failedCount: 2 }) }))).toEqual([
      'USD',
      'EUR',
      'BRL',
    ]);
    expect(offeredCurrencies(currenciesInUse({ overview: overviewOf({ currency: 'BRL', refunded: { count: 1, amount: 100 } }) }))).toEqual([
      'USD',
      'EUR',
      'BRL',
    ]);
  });

  it('the currency that is selected is always offered (a link that names BRL keeps working), in the order of CURRENCIES', () => {
    expect(offeredCurrencies(new Set(), 'BRL')).toEqual(['USD', 'EUR', 'BRL']);
    expect(offeredCurrencies(new Set(), 'EUR')).toEqual(['USD', 'EUR']);
    expect(offeredCurrencies(new Set(['BRL', 'EUR']))).toEqual([...CURRENCIES]);
  });
});
