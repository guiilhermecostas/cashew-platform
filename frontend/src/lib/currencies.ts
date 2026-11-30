import { CURRENCIES, type BalanceDto, type Currency, type OverviewDto } from '@cashew/shared';

/**
 * Which currencies a currency switch offers. USD and EUR are always there (every merchant can be paid in them). Every other currency (today BRL, which is only
 * paid with Pix) is offered only to an account that has some of it: money in the balance, or payments in the overview window. A merchant who never sold in
 * it sees no extra tab; one who did finds it, and a link that already names it (`?currency=BRL`) keeps working.
 */
export const ALWAYS_OFFERED_CURRENCIES = ['USD', 'EUR'] as const satisfies readonly Currency[];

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
