import { PAYOUT_NETWORK_META, WITHDRAWAL_SYMBOL, type Currency, type PayoutNetwork } from '@cashew/shared';
import { currentLocale } from '../../i18n';
import { numberFormatter } from '../../lib/format';

const twoDecimals = { minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

/** 9_500 → "95.00 USDT" / "95,00 USDT" (USDT is counted in cents, like every amount here). */
export const usdt = (cents: number): string => `${numberFormatter(twoDecimals).format(cents / 100)} USDT`;

/** "US$100.00" / "US$ 100,00" / "R$ 100,00": how a minimum or a limit is written in a message (the shared helper is English-only). */
export function withdrawalAmount(minor: number, currency: Currency): string {
  const n = numberFormatter(twoDecimals).format(minor / 100);
  const symbol = WITHDRAWAL_SYMBOL[currency];
  return currentLocale() === 'en' ? `${symbol}${n}` : `${symbol} ${n}`;
}

/** An exchange rate written with a point by the shared package / the server ("1.0850"): in a language that uses a comma it is shown with the comma. */
export const rateText = (rate: string): string => {
  const decimal = numberFormatter().format(1.5).charAt(1);
  return decimal === '.' ? rate : rate.replace('.', decimal);
};

/** "Tron (TRC20)" for a withdrawal's network (a proper name: never translated), "—" when it has none (a simulated test withdrawal). */
export const networkText = (n: PayoutNetwork | null): string => (n ? PAYOUT_NETWORK_META[n].label : '—');

/** A transaction hash shortened for a table cell: the start and the end are enough to recognise it, the full value is on the copy button. */
export const shortHash = (h: string): string => (h.length > 18 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h);
