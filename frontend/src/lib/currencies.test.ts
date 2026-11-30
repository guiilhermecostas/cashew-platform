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
  it('every currency is offered to every account: BRL shows (with an honest empty state) before the first Pix payment', () => {
    expect(offeredCurrencies(new Set())).toEqual(['USD', 'EUR', 'BRL']);
    expect(offeredCurrencies(currenciesInUse({ balances: CURRENCIES.map((c) => balance(c)) }))).toEqual([...CURRENCIES]);
    expect([...ALWAYS_OFFERED_CURRENCIES]).toEqual([...CURRENCIES]); // a new currency must be added to the list on purpose (or hidden on purpose)
  });

  it('what an account has in a currency is still read from the balances and the overview', () => {
    expect(currenciesInUse({ balances: [balance('BRL', 500)] })).toEqual(new Set(['BRL']));
    expect(currenciesInUse({ balances: [balance('BRL', 0, 500)] })).toEqual(new Set(['BRL']));
    expect(currenciesInUse({ balances: [balance('BRL')] })).toEqual(new Set());
    expect(currenciesInUse({ overview: overviewOf({ currency: 'BRL', succeededCount: 1 }) })).toEqual(new Set(['BRL']));
    expect(currenciesInUse({ overview: overviewOf({ currency: 'BRL', failedCount: 2 }) })).toEqual(new Set(['BRL']));
    expect(currenciesInUse({ overview: overviewOf({ currency: 'BRL', refunded: { count: 1, amount: 100 } }) })).toEqual(new Set(['BRL']));
  });

  it('the selected currency is offered too, in the order of CURRENCIES', () => {
    expect(offeredCurrencies(new Set(), 'BRL')).toEqual(['USD', 'EUR', 'BRL']);
    expect(offeredCurrencies(new Set(['BRL', 'EUR']))).toEqual([...CURRENCIES]);
  });
});
