import { PAYOUT_NETWORK_META, type PayoutNetwork } from '@cashew/shared';

/** 9_500 → "95.00 USDT" (USDT is counted in cents, like every amount here). */
export const usdt = (cents: number): string =>
  `${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)} USDT`;

/** "Tron (TRC20)" for a withdrawal's network, "—" when it has none (a simulated test withdrawal). */
export const networkText = (n: PayoutNetwork | null): string => (n ? PAYOUT_NETWORK_META[n].label : '—');

/** A transaction hash shortened for a table cell: the start and the end are enough to recognise it, the full value is on the copy button. */
export const shortHash = (h: string): string => (h.length > 18 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h);
