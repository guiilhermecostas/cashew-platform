import {
  CARD_BRANDS,
  CURRENCIES,
  SUPPORTED_PAYMENT_METHODS,
  type CardBrand,
  type Currency,
  type OverviewCurrencyDto,
  type OverviewDto,
  type PaymentMethod,
} from '@cashew/shared';
import { numberFormatter } from '../../lib/format';
import { tn } from '../../i18n';

/** Percentage change vs the previous period, or null when there is no previous volume to compare with. Integer inputs (minor units). */
export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

/** True when the account has never processed a payment (nothing recent, nothing in the window). */
export function isOverviewEmpty(o: OverviewDto): boolean {
  return o.recent.length === 0 && o.currencies.every((c) => c.succeededCount === 0 && c.failedCount === 0 && c.gross === 0);
}

/** The currency to show first: the one with data (USD wins ties). */
export function defaultCurrency(o: OverviewDto): Currency {
  const has = (c: OverviewCurrencyDto) => c.succeededCount + c.failedCount > 0 || c.gross > 0;
  const withData = CURRENCIES.find((cur) => {
    const c = o.currencies.find((x) => x.currency === cur);
    return !!c && has(c);
  });
  return withData ?? 'USD';
}

/** "—" when nothing was processed, otherwise e.g. "96.7%". successRate is a 0..1 fraction. */
export function formatSuccessRate(c: Pick<OverviewCurrencyDto, 'successRate' | 'failedCount' | 'succeededCount'>): string {
  if (c.successRate === 0 && c.failedCount === 0 && c.succeededCount === 0) return '—';
  return `${numberFormatter({ minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(c.successRate * 100)}%`;
}

/** Axis label without ".00" noise: "$1,200.00" -> "$1,200". */
export const trimZeros = (s: string) => s.replace(/[.,]00(?=\D*$)/, '');

/**
 * The cards of the "payment methods" column on Home, in default order: each card network on its own (approval is tracked per network),
 * then the wallets. Only what Cash.ew processes today, the same in both currencies; other (legacy) methods are not listed.
 */
export type MethodKey = CardBrand | Exclude<(typeof SUPPORTED_PAYMENT_METHODS)[number], 'card'> | 'pix';
export const HOME_METHOD_KEYS: readonly MethodKey[] = [...CARD_BRANDS, ...SUPPORTED_PAYMENT_METHODS.filter((m) => m !== 'card')];
/** BRL is paid with Pix only, so its column has the one card that can ever have data; the cards and wallets would be zeros that mean nothing. */
const keysFor = (currency: Currency): readonly MethodKey[] => (currency === 'BRL' ? ['pix'] : HOME_METHOD_KEYS);

export interface MethodRow {
  key: MethodKey;
  method: PaymentMethod;
  /** The card network for a card row, otherwise null. */
  brand: CardBrand | null;
  total: number;
  /** Succeeded or later refunded: a refund never lowers the approval rate. */
  approved: number;
  /** approved / total, 0..1. */
  successRate: number;
  amount: number;
  series: number[];
}

const isBrand = (k: MethodKey): k is CardBrand => (CARD_BRANDS as readonly string[]).includes(k);

/** One row per method the currency can be paid with (zero-filled when there is no data), most used first; ties keep the default order. */
export function methodRows(c: Pick<OverviewCurrencyDto, 'cardBrands' | 'methods'> | undefined, currency: Currency = 'USD'): MethodRow[] {
  const brands = new Map((c?.cardBrands ?? []).map((b) => [b.brand, b]));
  const methods = new Map((c?.methods ?? []).map((m) => [m.method, m]));
  const empty = { total: 0, approved: 0, successRate: 0, amount: 0, series: [] as number[] };
  return keysFor(currency)
    .map((key, i) => {
      const brand = isBrand(key) ? key : null;
      const method: PaymentMethod = brand ? 'card' : (key as PaymentMethod);
      const stats = brand ? brands.get(brand) : methods.get(method);
      const { total, approved, successRate, amount, series } = stats ?? empty;
      return { row: { key, method, brand, total, approved, successRate, amount, series } satisfies MethodRow, i };
    })
    .sort((a, b) => b.row.total - a.row.total || a.i - b.i)
    .map((x) => x.row);
}

/** "1 transaction" / "12 transactions". */
export const countLabel = (n: number) => tn(n, '{n} transaction', '{n} transactions');
