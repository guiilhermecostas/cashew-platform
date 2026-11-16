import {
  ChargebackReasonSchema,
  ChargebackStatusSchema,
  CurrencySchema,
  PaymentSearchSchema,
  parseMajorToMinor,
  type ChargebackReason,
  type ChargebackStatus,
  type Currency,
} from '@cashew/shared';
import { parseYmd, rangeToInstants, validateRange } from '../payments/filters';

/**
 * The Chargebacks filters. Like the payments ones they live in the URL (`?q=&status=&reason=&currency=&from=&to=&min=&max=&needsResponse=true`), so a
 * filtered view survives a reload and can be shared; anything invalid in the URL is ignored. `from` / `to` are the viewer's LOCAL calendar days; they
 * become UTC instants only when the request is built. `min` / `max` are typed in major units ("12.50") and sent in minor units.
 */
export interface ChargebackFilters {
  q?: string | undefined;
  status?: ChargebackStatus | undefined;
  reason?: ChargebackReason | undefined;
  currency?: Currency | undefined;
  from?: string | undefined;
  to?: string | undefined;
  min?: string | undefined;
  max?: string | undefined;
  needsResponse?: boolean | undefined;
}
export const FILTER_PARAMS = ['q', 'status', 'reason', 'currency', 'from', 'to', 'min', 'max', 'needsResponse'] as const;
export type FilterParam = (typeof FILTER_PARAMS)[number];
/** A change to the URL: a filter, or `id` (the chargeback whose detail is open). */
export type FilterPatch = Partial<Record<FilterParam | 'id', string | undefined>>;

const amountOk = (s: string | null): string | undefined => (s && parseMajorToMinor(s) !== null ? s.trim() : undefined);

export function readFilters(params: URLSearchParams): ChargebackFilters {
  const from = parseYmd(params.get('from')) ? params.get('from')! : undefined;
  const to = parseYmd(params.get('to')) ? params.get('to')! : undefined;
  const rangeOk = validateRange(from, to) === null;
  return {
    q: PaymentSearchSchema.safeParse(params.get('q') ?? '').data,
    status: ChargebackStatusSchema.safeParse(params.get('status')).data,
    reason: ChargebackReasonSchema.safeParse(params.get('reason')).data,
    currency: CurrencySchema.safeParse(params.get('currency')).data,
    from: rangeOk ? from : undefined,
    to: rangeOk ? to : undefined,
    min: amountOk(params.get('min')),
    max: amountOk(params.get('max')),
    needsResponse: params.get('needsResponse') === 'true' ? true : undefined,
  };
}

/** A new URL with the patch applied (an empty value removes the parameter). */
export function writeFilters(base: URLSearchParams, patch: FilterPatch): URLSearchParams {
  const next = new URLSearchParams(base);
  for (const [k, v] of Object.entries(patch)) {
    if (v) next.set(k, v);
    else next.delete(k);
  }
  return next;
}

export const hasActiveFilters = (f: ChargebackFilters): boolean => FILTER_PARAMS.some((k) => f[k] !== undefined);
export const filtersKey = (f: ChargebackFilters): string => JSON.stringify(FILTER_PARAMS.map((k) => f[k] ?? null));

/** The query string parameters of the API for these filters. */
export function filtersToQuery(f: ChargebackFilters): Record<string, string | number | boolean | undefined> {
  const { createdFrom, createdTo } = rangeToInstants(f.from, f.to);
  return {
    q: f.q,
    status: f.needsResponse ? undefined : f.status,
    reason: f.reason,
    currency: f.currency,
    openedFrom: createdFrom,
    openedTo: createdTo,
    minAmount: f.min ? (parseMajorToMinor(f.min) ?? undefined) : undefined,
    maxAmount: f.max ? (parseMajorToMinor(f.max) ?? undefined) : undefined,
    needsResponse: f.needsResponse ? true : undefined,
  };
}

/** A message when the two amounts cannot be used together. */
export function amountRangeProblem(min: string | undefined, max: string | undefined): boolean {
  const a = min ? parseMajorToMinor(min) : null;
  const b = max ? parseMajorToMinor(max) : null;
  return a !== null && b !== null && a > b;
}
