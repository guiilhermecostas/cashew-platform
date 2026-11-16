import {
  CURRENCIES,
  KPI_BRANDS,
  KPI_COMPARE_DIMENSIONS,
  KPI_COMPARE_METRICS,
  KPI_COMPARE_MODES,
  KPI_GRANULARITIES,
  KPI_MAX_AMOUNT,
  KPI_MAX_REPORT_DAYS,
  KPI_STATUS_FILTERS,
  PAYMENT_METHODS,
  addDays,
  dayNumber,
  isRealDay,
  windowDays,
  type Currency,
  type KpiBrand,
  type KpiCompareDimension,
  type KpiCompareMetric,
  type KpiCompareMode,
  type KpiGranularityParam,
  type KpiStatusFilter,
  type PaymentMethod,
} from '@cashew/shared';
import { t, tc } from '../../i18n';
import { METHOD_LABEL } from '../payments/meta';
import { lazyLabels } from './lazyLabels';

/**
 * The state of the KPI filter bar, kept in the URL so a report can be shared and survives a reload. Everything read from the URL is validated:
 * a value that is not allowed falls back to its default (the page never breaks on a hand-edited address), and nothing here is ever personal data.
 * Dates are LOCAL calendar days (YYYY-MM-DD) of the viewer's zone; amounts are typed in major units ("12.50") and sent in minor units.
 */
export const RANGE_PRESETS = ['7d', '30d', '90d', '12m', 'this_month', 'last_month', 'custom'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];
export const RANGE_LABEL: Record<RangePreset, string> = lazyLabels({
  '7d': () => t('7 days'),
  '30d': () => t('30 days'),
  '90d': () => t('90 days'),
  '12m': () => t('12 months'),
  this_month: () => t('This month'),
  last_month: () => t('Last month'),
  custom: () => t('Custom'),
});
export const COMPARE_LABEL: Record<KpiCompareMode, string> = lazyLabels({
  previous: () => t('Previous period'),
  year: () => t('Same period last year'),
  custom: () => t('Custom period'),
  none: () => t('No comparison'),
});
export const GRANULARITY_LABEL: Record<KpiGranularityParam, string> = lazyLabels({
  auto: () => t('Automatic'),
  day: () => t('Day'),
  week: () => t('Week'),
  month: () => t('Month'),
});
/** The status of a payment in the filter (contexts: "aprovado" / "recusado" / "reembolsado", like the payments list). */
export const STATUS_FILTER_LABEL: Record<KpiStatusFilter, string> = lazyLabels({
  approved: () => tc('payment', 'Approved'),
  rejected: () => tc('payment', 'Rejected'),
  refunded: () => tc('payment', 'Refunded'),
});
export const BRAND_LABEL: Record<KpiBrand, string> = lazyLabels({
  visa: () => 'Visa',
  mastercard: () => 'Mastercard',
  other: () => t('Other methods'),
});

export interface KpiFilters {
  range: RangePreset;
  from?: string;
  to?: string;
  compare: KpiCompareMode;
  compareFrom?: string;
  compareTo?: string;
  granularity: KpiGranularityParam;
  currency: Currency;
  method?: PaymentMethod;
  brand?: KpiBrand;
  status?: KpiStatusFilter;
  /** As typed, in major units. */
  min?: string;
  max?: string;
  metric: KpiCompareMetric;
  dimension: KpiCompareDimension;
}
export const DEFAULT_FILTERS: KpiFilters = {
  range: '30d',
  compare: 'previous',
  granularity: 'auto',
  currency: 'USD',
  metric: 'gross',
  dimension: 'time',
};

const one = <T extends string>(v: string | null, allowed: readonly T[]): T | undefined =>
  v !== null && (allowed as readonly string[]).includes(v) ? (v as T) : undefined;
const day = (v: string | null): string | undefined => (v !== null && isRealDay(v) ? v : undefined);
/** "12", "12.5" or "12.50" (at most 10 integer digits) → the text itself; anything else → undefined. */
const money = (v: string | null): string | undefined => (v !== null && /^\d{1,10}(\.\d{1,2})?$/.test(v) ? v : undefined);

/** Amount typed in major units → minor units (an integer), or null when it is not a valid amount. */
export function majorToMinor(v: string | undefined): number | null {
  if (v === undefined || !/^\d{1,10}(\.\d{1,2})?$/.test(v)) return null;
  const [whole, frac = ''] = v.split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return minor <= KPI_MAX_AMOUNT ? minor : null;
}

export function parseFilters(p: URLSearchParams): KpiFilters {
  const f: KpiFilters = {
    range: one(p.get('range'), RANGE_PRESETS) ?? DEFAULT_FILTERS.range,
    compare: one(p.get('compare'), KPI_COMPARE_MODES) ?? DEFAULT_FILTERS.compare,
    granularity: one(p.get('gran'), KPI_GRANULARITIES) ?? DEFAULT_FILTERS.granularity,
    currency: one(p.get('currency'), CURRENCIES) ?? DEFAULT_FILTERS.currency,
    metric: one(p.get('metric'), KPI_COMPARE_METRICS) ?? DEFAULT_FILTERS.metric,
    dimension: one(p.get('dim'), KPI_COMPARE_DIMENSIONS) ?? DEFAULT_FILTERS.dimension,
  };
  const set = <K extends 'from' | 'to' | 'compareFrom' | 'compareTo' | 'method' | 'brand' | 'status' | 'min' | 'max'>(
    k: K,
    v: KpiFilters[K] | undefined,
  ) => {
    if (v !== undefined) f[k] = v;
  };
  set('from', day(p.get('from')));
  set('to', day(p.get('to')));
  set('compareFrom', day(p.get('cfrom')));
  set('compareTo', day(p.get('cto')));
  set('method', one(p.get('method'), PAYMENT_METHODS));
  set('brand', one(p.get('brand'), KPI_BRANDS));
  set('status', one(p.get('status'), KPI_STATUS_FILTERS));
  set('min', money(p.get('min')));
  set('max', money(p.get('max')));
  return f;
}

const PARAM: Record<keyof KpiFilters, string> = {
  range: 'range',
  from: 'from',
  to: 'to',
  compare: 'compare',
  compareFrom: 'cfrom',
  compareTo: 'cto',
  granularity: 'gran',
  currency: 'currency',
  method: 'method',
  brand: 'brand',
  status: 'status',
  min: 'min',
  max: 'max',
  metric: 'metric',
  dimension: 'dim',
};

/**
 * The URL after a change: every other parameter is kept as it is, filters at their default value are left out (short, clean addresses), and
 * the custom dates only travel with a custom range / comparison.
 */
export function writeFilters(
  current: URLSearchParams,
  patch: Partial<{ [K in keyof KpiFilters]: KpiFilters[K] | undefined }>,
): URLSearchParams {
  const next: KpiFilters = { ...parseFilters(current) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete (next as unknown as Record<string, unknown>)[k];
    else (next as unknown as Record<string, unknown>)[k] = v;
  }
  if (next.range !== 'custom') {
    delete next.from;
    delete next.to;
  }
  if (next.compare !== 'custom') {
    delete next.compareFrom;
    delete next.compareTo;
  }
  const out = new URLSearchParams(current);
  for (const name of Object.values(PARAM)) out.delete(name);
  for (const [k, v] of Object.entries(next) as Array<[keyof KpiFilters, string | undefined]>) {
    if (v === undefined) continue;
    if (k !== 'range' && k !== 'currency' && v === (DEFAULT_FILTERS as unknown as Record<string, unknown>)[k]) continue;
    out.set(PARAM[k], v);
  }
  // The range and the currency are always written (the legacy overview links rely on them).
  out.set('range', next.range);
  out.set('currency', next.currency);
  return out;
}

/** Today's calendar day in a time zone ("YYYY-MM-DD"). An unknown zone counts as UTC. */
export function todayKey(tz: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export interface Period {
  from: string;
  to: string;
}
export interface ResolvedPeriod extends Period {
  /** False when the URL asked for a custom range that cannot be used: the default (30 days) is shown instead, with this message. */
  valid: boolean;
  error?: string;
}
const monthStart = (key: string): string => `${key.slice(0, 7)}-01`;
const lastDayOfPrevMonth = (key: string): string => addDays(monthStart(key), -1);

export function resolvePeriod(f: Pick<KpiFilters, 'range' | 'from' | 'to'>, today: string): ResolvedPeriod {
  const back = (n: number): ResolvedPeriod => ({ from: addDays(today, -(n - 1)), to: today, valid: true });
  switch (f.range) {
    case '7d':
      return back(7);
    case '30d':
      return back(30);
    case '90d':
      return back(90);
    case '12m':
      return back(365);
    case 'this_month':
      return { from: monthStart(today), to: today, valid: true };
    case 'last_month': {
      const to = lastDayOfPrevMonth(today);
      return { from: monthStart(to), to, valid: true };
    }
    case 'custom': {
      const fallback = back(30);
      if (!f.from || !f.to) return { ...fallback, valid: false, error: t('Choose the first and the last day of the period.') };
      if (f.to < f.from) return { ...fallback, valid: false, error: t('The last day must not be before the first day.') };
      if (windowDays(f.from, f.to) > KPI_MAX_REPORT_DAYS)
        return { ...fallback, valid: false, error: t('A report covers at most {n} days.', { n: KPI_MAX_REPORT_DAYS }) };
      return { from: f.from, to: f.to, valid: true };
    }
  }
}

/** The comparison mode the API will be asked for: a custom comparison that cannot be used falls back to the previous period (with a message). */
export function resolveCompare(f: Pick<KpiFilters, 'compare' | 'compareFrom' | 'compareTo'>): {
  mode: KpiCompareMode;
  from?: string;
  to?: string;
  error?: string;
} {
  if (f.compare !== 'custom') return { mode: f.compare };
  if (!f.compareFrom || !f.compareTo) return { mode: 'previous', error: t('Choose the first and the last day of the comparison period.') };
  if (f.compareTo < f.compareFrom) return { mode: 'previous', error: t('The comparison must not end before it starts.') };
  if (windowDays(f.compareFrom, f.compareTo) > KPI_MAX_REPORT_DAYS)
    return { mode: 'previous', error: t('A comparison covers at most {n} days.', { n: KPI_MAX_REPORT_DAYS }) };
  return { mode: 'custom', from: f.compareFrom, to: f.compareTo };
}

export interface ApiContext {
  mode: 'test' | 'live';
  tz: string;
  today: string;
}
/** The query string parameters of a report (strings only). `format` is added by the caller for an export. */
export function toApiQuery(f: KpiFilters, ctx: ApiContext, withCompareBuilder = false): Record<string, string> {
  const period = resolvePeriod(f, ctx.today);
  const cmp = resolveCompare(f);
  const q: Record<string, string> = {
    mode: ctx.mode,
    currency: f.currency,
    tz: ctx.tz,
    from: period.from,
    to: period.to,
    compare: cmp.mode,
    granularity: f.granularity,
  };
  if (cmp.mode === 'custom' && cmp.from && cmp.to) {
    q.compareFrom = cmp.from;
    q.compareTo = cmp.to;
  }
  if (f.method) q.method = f.method;
  if (f.brand) q.brand = f.brand;
  if (f.status) q.status = f.status;
  const min = majorToMinor(f.min);
  const max = majorToMinor(f.max);
  if (min !== null) q.minAmount = String(min);
  if (max !== null && (min === null || max >= min)) q.maxAmount = String(max);
  if (withCompareBuilder) {
    q.metric = f.metric;
    q.dimension = f.dimension;
  }
  return q;
}

export interface Chip {
  id: string;
  label: string;
  /** What to change to remove this filter. */
  clear: Partial<{ [K in keyof KpiFilters]: KpiFilters[K] | undefined }>;
}
/** "By day" / "By week" / "By month": the bucket size, as a whole phrase of its own. */
const granularityChip = (g: Exclude<KpiGranularityParam, 'auto'>): string =>
  g === 'day' ? t('By day') : g === 'week' ? t('By week') : t('By month');
/** One chip per filter that is not at its default, for the "active filters" line. The range, currency and comparison have their own controls. */
export function activeChips(f: KpiFilters): Chip[] {
  const chips: Chip[] = [];
  if (f.method)
    chips.push({ id: 'method', label: t('Method: {method}', { method: METHOD_LABEL[f.method] }), clear: { method: undefined } });
  if (f.brand) chips.push({ id: 'brand', label: t('Card: {brand}', { brand: BRAND_LABEL[f.brand] }), clear: { brand: undefined } });
  if (f.status)
    chips.push({ id: 'status', label: t('Status: {status}', { status: STATUS_FILTER_LABEL[f.status] }), clear: { status: undefined } });
  const lo = majorToMinor(f.min) !== null ? f.min : undefined;
  const hi = majorToMinor(f.max) !== null ? f.max : undefined;
  if (lo || hi)
    chips.push({
      id: 'amount',
      label:
        lo && hi
          ? t('Amount: {from} to {to}', { from: lo, to: hi })
          : lo
            ? t('Amount: from {from}', { from: lo })
            : t('Amount: up to {to}', { to: hi! }),
      clear: { min: undefined, max: undefined },
    });
  if (f.granularity !== 'auto') chips.push({ id: 'granularity', label: granularityChip(f.granularity), clear: { granularity: 'auto' } });
  return chips;
}

/** Days of a period as the "N days" caption. */
export const periodDays = (p: Period): number => dayNumber(p.to) - dayNumber(p.from) + 1;
