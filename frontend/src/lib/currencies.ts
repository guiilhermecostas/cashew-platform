import { CURRENCIES, type BalanceDto, type Currency, type OverviewDto } from '@cashew/shared';
import { t } from '../i18n';

/** The name of a currency in the language of the screen ("US dollars"), for lists and headings. Every currency of `CURRENCIES` has one: the table is checked by the compiler. */
export const currencyName = (c: Currency): string => ({ USD: t('US dollars'), EUR: t('Euros'), BRL: t('Brazilian reais') })[c];

/**
 * Which currencies a currency switch offers. Every currency Cash.ew settles in is always offered (USD, EUR and BRL): a merchant must be able to open the BRL
 * tab and see its Pix payments and balance (or an honest empty state) without having to sell in it first. `offeredCurrencies` keeps the same shape as before,
 * so a currency that must one day be hidden until used only needs to leave this list.
 */
export const ALWAYS_OFFERED_CURRENCIES = ['USD', 'EUR', 'BRL'] as const satisfies readonly Currency[];

/** The currencies in which the account has money or payments, from the data a page already has. */
export function currenciesInUse(src: { overview?: OverviewDto | undefined; balances?: readonly BalanceDto[] | undefined }): Set<Currency> {
  const used = new Set<Currency>();
  for (const b of src.balances ?? []) if (b.available !== 0 || b.pending !== 0) used.add(b.currency);
  for (const c of src.overview?.currencies ?? [])
    if (c.succeededCount + c.failedCount > 0 || c.gross !== 0 || c.refunded.count > 0) used.add(c.currency);
  return used;
}

/** The currencies to offer, in the order of `CURRENCIES`: the always-offered ones, those in use, and the one that is selected right now. */
export function offeredCurrencies(inUse: ReadonlySet<Currency>, selected?: Currency | null): Currency[] {
  return CURRENCIES.filter((c) => (ALWAYS_OFFERED_CURRENCIES as readonly Currency[]).includes(c) || inUse.has(c) || c === selected);
}
