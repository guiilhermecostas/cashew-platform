import {
  CurrencySchema,
  PAYMENT_MAX_RANGE_DAYS,
  PaymentFilterMethodSchema,
  PaymentSearchSchema,
  PaymentStatusSchema,
  PixStatusSchema,
  type Currency,
  type PaymentFilterMethod,
  type PaymentStatus,
  type PixStatus,
} from '@cashew/shared';
import { msg, t, tn } from '../../i18n';
import { formatDate, formatNumber } from '../../lib/format';
import { PIX_STATUS_LABEL } from './pixLabels';
import { STATUS_LABEL } from './meta';
import { methodFilterLabel } from './methodFilters';

/**
 * The Payments filters. They live in the URL (`?q=&status=&currency=&method=&from=&to=`), so a filtered view survives a reload,
 * back/forward and sharing. `from` and `to` are the viewer's LOCAL calendar days (`YYYY-MM-DD`, both inclusive); they are turned into
 * UTC instants only when the request is built, with the browser's time zone, so the API needs no time zone logic.
 *
 * `method=pix` turns the page into the list of Pix CHARGES (ADR-0032), which has its own states (`pixStatus`: pending, paid, refund requested, refunded,
 * MED, expired) and only BRL: in that view `status` and `currency` do not apply, and outside it `pixStatus` does not.
 */
export interface PaymentFilters {
  q?: string | undefined;
  status?: PaymentStatus | undefined;
  currency?: Currency | undefined;
  method?: PaymentFilterMethod | undefined;
  pixStatus?: PixStatus | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

export const FILTER_PARAMS = ['q', 'status', 'currency', 'method', 'pixStatus', 'from', 'to'] as const;
export type FilterParam = (typeof FILTER_PARAMS)[number];

// ── local calendar days ─────────────────────────────────────────────────────────────────────────────────────────────

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n: number) => String(n).padStart(2, '0');

/** A local `Date` at 00:00 for a real calendar day between 2000 and 2100, otherwise `null` ("2026-02-31" is not a day). */
export function parseYmd(s: string | null | undefined): Date | null {
  const m = s ? YMD.exec(s) : null;
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 2000 || y > 2100) return null;
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? date : null;
}
/** The local calendar day of a date as `YYYY-MM-DD`. */
export const toYmd = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Whole calendar days from a to b (DST-proof: both are compared as UTC midnights). */
const daysBetween = (a: Date, b: Date): number =>
  Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86_400_000);

/** A friendly message when `from`/`to` cannot be used together, or `null` when the range is fine (either end may be empty). */
export function validateRange(from: string | undefined, to: string | undefined): string | null {
  const a = from ? parseYmd(from) : null;
  const b = to ? parseYmd(to) : null;
  if ((from && !a) || (to && !b)) return t('Enter a valid date');
  if (a && b) {
    const span = daysBetween(a, b);
    if (span < 0) return t('The start date must be on or before the end date');
    if (span + 1 > PAYMENT_MAX_RANGE_DAYS) return t('Choose a range of at most {n} days', { n: PAYMENT_MAX_RANGE_DAYS });
  }
  return null;
}

/**
 * The instants the API expects: `createdFrom` = start of the first local day (inclusive), `createdTo` = start of the day AFTER the last
 * local day (exclusive). `Date` does the daylight-saving arithmetic.
 */
export function rangeToInstants(from: string | undefined, to: string | undefined): { createdFrom?: string; createdTo?: string } {
  const a = parseYmd(from);
  const b = parseYmd(to);
  return {
    ...(a ? { createdFrom: a.toISOString() } : {}),
    ...(b ? { createdTo: addDays(b, 1).toISOString() } : {}),
  };
}

// ── presets ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export const RANGE_PRESETS = [
  { id: 'today', label: msg('Today') },
  { id: '7d', label: msg('7 days') },
  { id: '30d', label: msg('30 days') },
  { id: '90d', label: msg('90 days') },
  { id: 'month', label: msg('This month') },
] as const;
export type RangePresetId = (typeof RANGE_PRESETS)[number]['id'];

/** The `from`/`to` days of a preset, counted back from `now` ("7 days" = today and the six days before). */
export function presetRange(id: RangePresetId, now: Date = new Date()): { from: string; to: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = { today: 1, '7d': 7, '30d': 30, '90d': 90, month: 0 }[id];
  const start = id === 'month' ? new Date(today.getFullYear(), today.getMonth(), 1) : addDays(today, 1 - days);
  return { from: toYmd(start), to: toYmd(today) };
}
export function activePreset(from: string | undefined, to: string | undefined, now: Date = new Date()): RangePresetId | null {
  if (!from || !to) return null;
  return (
    RANGE_PRESETS.find((p) => {
      const r = presetRange(p.id, now);
      return r.from === from && r.to === to;
    })?.id ?? null
  );
}

// ── URL ⇄ filters ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Reads the filters from a URL. Anything invalid (unknown status, 200-character search, 31 February, a reversed range…) is ignored. */
export function readFilters(params: URLSearchParams): PaymentFilters {
  const from = parseYmd(params.get('from')) ? params.get('from')! : undefined;
  const to = parseYmd(params.get('to')) ? params.get('to')! : undefined;
  const rangeOk = validateRange(from, to) === null;
  const method = PaymentFilterMethodSchema.safeParse(params.get('method')).data;
  const pix = method === 'pix';
  return {
    q: PaymentSearchSchema.safeParse(params.get('q') ?? '').data,
    status: pix ? undefined : PaymentStatusSchema.safeParse(params.get('status')).data,
    currency: pix ? undefined : CurrencySchema.safeParse(params.get('currency')).data,
    method,
    pixStatus: pix ? PixStatusSchema.safeParse(params.get('pixStatus')).data : undefined,
    from: rangeOk ? from : undefined,
    to: rangeOk ? to : undefined,
  };
}

/** Applies a change to the URL parameters: empty values are removed, a changed filter drops nothing else (`payment` stays). */
export function writeFilters(prev: URLSearchParams, patch: Partial<Record<FilterParam, string | undefined>>): URLSearchParams {
  const next = new URLSearchParams(prev);
  for (const [k, v] of Object.entries(patch)) {
    if (v) next.set(k, v);
    else next.delete(k);
  }
  return next;
}

export const hasActiveFilters = (f: PaymentFilters): boolean => FILTER_PARAMS.some((k) => !!f[k]);

/** Query parameters of `GET /api/payments` for these filters (without mode, limit and cursor). */
export function filtersToQuery(f: PaymentFilters) {
  return {
    q: f.q,
    status: f.status,
    currency: f.currency,
    method: f.method,
    ...rangeToInstants(f.from, f.to),
  };
}
/** A stable cache key for the filters. */
export const filtersKey = (f: PaymentFilters): string => JSON.stringify(FILTER_PARAMS.map((k) => f[k] ?? null));

// ── what is applied, in words ───────────────────────────────────────────────────────────────────────────────────────

export interface FilterChip {
  /** The URL parameters this chip clears. */
  clears: FilterParam[];
  label: string;
}
const shortDay = (ymd: string) => {
  const d = parseYmd(ymd);
  return d ? formatDate(d) : ymd;
};
export function describeRange(f: Pick<PaymentFilters, 'from' | 'to'>): string | null {
  if (f.from && f.to) return f.from === f.to ? shortDay(f.from) : `${shortDay(f.from)} – ${shortDay(f.to)}`;
  if (f.from) return t('from {date}', { date: shortDay(f.from) });
  if (f.to) return t('until {date}', { date: shortDay(f.to) });
  return null;
}
export function filterChips(f: PaymentFilters): FilterChip[] {
  const chips: FilterChip[] = [];
  if (f.q) chips.push({ clears: ['q'], label: t('Search: “{q}”', { q: f.q }) });
  if (f.status) chips.push({ clears: ['status'], label: t('Status: {status}', { status: STATUS_LABEL(f.status) }) });
  if (f.pixStatus) chips.push({ clears: ['pixStatus'], label: t('Status: {status}', { status: PIX_STATUS_LABEL(f.pixStatus) }) });
  if (f.currency) chips.push({ clears: ['currency'], label: t('Currency: {currency}', { currency: f.currency }) });
  if (f.method) chips.push({ clears: ['method'], label: t('Method: {method}', { method: methodFilterLabel(f.method) }) });
  const range = describeRange(f);
  if (range) chips.push({ clears: ['from', 'to'], label: t('Created: {range}', { range }) });
  return chips;
}

/** Footer under the table. Truthful with pagination: `total` (first page) is exact up to a cap, `hasMore` says whether "Load more" is offered. */
export function resultsSummary(o: {
  shown: number;
  total?: number | undefined;
  capped?: boolean | undefined;
  hasMore: boolean;
  filtered: boolean;
}): string {
  const nTotal = o.total !== undefined ? formatNumber(o.total) + (o.capped ? '+' : '') : '';
  if (!o.hasMore)
    return o.filtered
      ? tn(o.shown, 'Showing {n} payment matching your filters', 'Showing {n} payments matching your filters')
      : tn(o.shown, 'Showing {n} payment (all)', 'Showing {n} payments (all)');
  if (o.total !== undefined && o.total > o.shown)
    return o.filtered
      ? t('Showing {shown} of {total} payments matching your filters', { shown: formatNumber(o.shown), total: nTotal })
      : t('Showing {shown} of {total} payments', { shown: formatNumber(o.shown), total: nTotal });
  return o.filtered
    ? tn(o.shown, 'Showing {n} payment matching your filters', 'Showing {n} payments matching your filters')
    : tn(o.shown, 'Showing {n} payment', 'Showing {n} payments');
}
