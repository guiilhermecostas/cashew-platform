import { z } from 'zod';
import { CurrencySchema } from './payments.js';
import { KPI_BRANDS, KPI_DECLINE_REASONS, KPI_TZ_MAX, KPI_TZ_PATTERN } from './kpi.js';
import { ModeSchema, PAYOUT_STATUSES, PaymentMethodSchema } from './enums.js';
import { PAYOUT_NETWORKS } from './payout-networks.js';

/**
 * KPI REPORTS (`GET /api/kpi/<topic>`): one report per topic behind the sub-tabs of the KPI page, all driven by the same filters.
 * Dashboard-internal (session only), never part of the public `/v1` API. Conventions, see docs/kpi.md:
 *  - dates are LOCAL calendar days of the viewer's zone (`YYYY-MM-DD`); the server turns them into instants with the zone's DST rules;
 *  - amounts are integers in minor units of the requested currency (currencies are never added together); rates are fractions 0..1;
 *  - every report can carry a second window (the comparison) computed with exactly the same filters;
 *  - nothing here ever identifies a customer: only counts and sums leave the server.
 */

export const KPI_REPORT_TOPICS = ['sales', 'payments', 'refunds', 'customers', 'payouts', 'fees', 'compare'] as const;
export type KpiReportTopic = (typeof KPI_REPORT_TOPICS)[number];

/** Longest window (and longest comparison window) a client may ask for. */
export const KPI_MAX_REPORT_DAYS = 400;
export const KPI_MIN_DAY = '2000-01-01';
export const KPI_MAX_DAY = '2100-12-31';
/** Largest amount filter, in minor units. */
export const KPI_MAX_AMOUNT = 1_000_000_000_000;
/** Rows a CSV export may hold (the reports themselves are far smaller: this is a safety cap). */
export const KPI_CSV_ROW_CAP = 5_000;

export const KPI_GRANULARITIES = ['auto', 'day', 'week', 'month'] as const;
export type KpiGranularityParam = (typeof KPI_GRANULARITIES)[number];
export type KpiBucketSize = 'day' | 'week' | 'month';
export const KPI_COMPARE_MODES = ['previous', 'year', 'none', 'custom'] as const;
export type KpiCompareMode = (typeof KPI_COMPARE_MODES)[number];
/** `approved` = succeeded or refunded later, `rejected` = failed, `refunded` = fully refunded payments. */
export const KPI_STATUS_FILTERS = ['approved', 'rejected', 'refunded'] as const;
export type KpiStatusFilter = (typeof KPI_STATUS_FILTERS)[number];

/** Edges (minor units) of the ticket-size bands of the Sales report: [0,10) [10,25) [25,50) [50,100) [100,250) [250,500) [500,1000) [1000,∞). */
export const KPI_TICKET_EDGES = [0, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000] as const;
/** Time-to-refund bands, in hours: under 1 h, under 1 day, under 7 days, under 30 days, longer. */
export const KPI_REFUND_BAND_HOURS = [1, 24, 168, 720] as const;
/** Payments per customer buckets of the Customers report. */
export const KPI_FREQUENCY_KEYS = ['1', '2', '3', '4-5', '6+'] as const;

// ── calendar-day arithmetic (pure; used by the server and by the web app so both agree on every window) ────────────────────────────────
const DAY_MS = 86_400_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date written as YYYY-MM-DD (2026-02-30 is not). */
export function isRealDay(key: string): boolean {
  if (!DAY_RE.test(key)) return false;
  const ms = Date.parse(`${key}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === key;
}
/** "YYYY-MM-DD" → whole days since 1970-01-01 (a calendar day, not an instant). */
export const dayNumber = (key: string): number => Math.round(Date.parse(`${key}T00:00:00Z`) / DAY_MS);
export const dayKeyOf = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const addDays = (key: string, n: number): string => dayKeyOf(dayNumber(key) + n);
/** Inclusive number of days of a window. */
export const windowDays = (from: string, to: string): number => dayNumber(to) - dayNumber(from) + 1;
/** The same calendar dates one year earlier (29 February → 28 February). */
export function yearEarlier(key: string): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return `${String(y - 1).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export interface KpiWindow {
  from: string;
  to: string;
  days: number;
}
/** The window a comparison refers to, or null for "none". `previous` = the equal-length window right before; `year` = the same dates a year earlier. */
export function comparisonWindow(
  current: { from: string; to: string },
  mode: KpiCompareMode,
  custom?: { from?: string | undefined; to?: string | undefined },
): KpiWindow | null {
  const days = windowDays(current.from, current.to);
  if (mode === 'none') return null;
  if (mode === 'previous') {
    const to = addDays(current.from, -1);
    return { from: addDays(to, -(days - 1)), to, days };
  }
  if (mode === 'year') {
    const from = yearEarlier(current.from);
    const to = yearEarlier(current.to);
    return { from, to, days: windowDays(from, to) };
  }
  if (!custom?.from || !custom.to) return null;
  return { from: custom.from, to: custom.to, days: windowDays(custom.from, custom.to) };
}

/** Day → week (≤ 62 days) is too coarse for a short range, so: up to 62 days by day, up to 270 days by week, longer by month. */
export const autoBucketSize = (days: number): KpiBucketSize => (days <= 62 ? 'day' : days <= 270 ? 'week' : 'month');

/** First local day (as a day number) of the bucket that holds `day`: the day itself, its Monday, or the first of its month. */
export function bucketStart(day: number, size: KpiBucketSize): number {
  if (size === 'day') return day;
  if (size === 'week') return day - ((((day + 3) % 7) + 7) % 7); // 1970-01-01 was a Thursday
  const d = new Date(day * DAY_MS);
  return Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / DAY_MS);
}
/** Every bucket key (its first day) that overlaps the window, oldest first. The first and the last bucket may be partial. */
export function bucketKeys(from: string, to: string, size: KpiBucketSize): string[] {
  const out: string[] = [];
  let b = bucketStart(dayNumber(from), size);
  const end = dayNumber(to);
  while (b <= end) {
    out.push(dayKeyOf(b));
    if (size === 'day') b += 1;
    else if (size === 'week') b += 7;
    else {
      const d = new Date(b * DAY_MS);
      b = Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / DAY_MS);
    }
  }
  return out;
}

/** Change between two values: absolute, and relative in percent (null when the base is 0: there is nothing to compare with). */
export function kpiDelta(current: number, previous: number): { abs: number; pct: number | null } {
  return { abs: current - previous, pct: previous > 0 ? ((current - previous) / previous) * 100 : null };
}

// ── query ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const day = z.string().refine(isRealDay, 'Use a real date as YYYY-MM-DD.');
const amount = z.coerce.number().int().min(0).max(KPI_MAX_AMOUNT);

const filterShape = {
  mode: ModeSchema.default('test'),
  currency: CurrencySchema.default('USD'),
  tz: z.string().max(KPI_TZ_MAX).regex(KPI_TZ_PATTERN, 'Not a valid time zone.').default('UTC'),
  from: day,
  to: day,
  compare: z.enum(KPI_COMPARE_MODES).default('previous'),
  compareFrom: day.optional(),
  compareTo: day.optional(),
  granularity: z.enum(KPI_GRANULARITIES).default('auto'),
  method: PaymentMethodSchema.optional(),
  brand: z.enum(KPI_BRANDS).optional(),
  status: z.enum(KPI_STATUS_FILTERS).optional(),
  minAmount: amount.optional(),
  maxAmount: amount.optional(),
  format: z.enum(['json', 'csv']).default('json'),
};

type FilterQuery = z.infer<z.ZodObject<typeof filterShape>>;
/** Cross-field rules shared by every report (and by the Compare builder). */
function checkFilters(v: FilterQuery, ctx: z.RefinementCtx): void {
  const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (v.from < KPI_MIN_DAY || v.to > KPI_MAX_DAY) bad('from', `Dates must be between ${KPI_MIN_DAY} and ${KPI_MAX_DAY}.`);
  if (v.to < v.from) bad('to', 'The end of the period must not be before its start.');
  else if (windowDays(v.from, v.to) > KPI_MAX_REPORT_DAYS) bad('to', `A report covers at most ${KPI_MAX_REPORT_DAYS} days.`);
  if (v.compare === 'custom') {
    if (!v.compareFrom || !v.compareTo) bad('compareFrom', 'Choose both dates of the comparison period.');
    else if (v.compareTo < v.compareFrom) bad('compareTo', 'The end of the comparison period must not be before its start.');
    else if (windowDays(v.compareFrom, v.compareTo) > KPI_MAX_REPORT_DAYS)
      bad('compareTo', `A comparison covers at most ${KPI_MAX_REPORT_DAYS} days.`);
    else if (v.compareFrom < KPI_MIN_DAY || v.compareTo > KPI_MAX_DAY)
      bad('compareFrom', `Dates must be between ${KPI_MIN_DAY} and ${KPI_MAX_DAY}.`);
  } else if (v.compareFrom || v.compareTo) bad('compareFrom', 'Comparison dates only apply to a custom comparison.');
  if (v.minAmount !== undefined && v.maxAmount !== undefined && v.minAmount > v.maxAmount)
    bad('maxAmount', 'The largest amount must not be below the smallest.');
  if (v.granularity !== 'auto' && v.to >= v.from && windowDays(v.from, v.to) <= KPI_MAX_REPORT_DAYS) {
    if (bucketKeys(v.from, v.to, v.granularity).length > KPI_MAX_REPORT_DAYS) bad('granularity', 'Too many buckets for this period.');
  }
}

/** Query of every report. The account is never a parameter: it comes from the session. Unknown parameters are refused. */
export const KpiReportQuerySchema = z.object(filterShape).strict().superRefine(checkFilters);
export type KpiReportQuery = z.infer<typeof KpiReportQuerySchema>;

/** Metrics and dimensions of the Compare builder (a closed allow-list: nothing here is ever pasted into SQL from the client). */
export const KPI_COMPARE_METRICS = [
  'gross',
  'net',
  'fees',
  'approved',
  'rejected',
  'approval_rate',
  'average_ticket',
  'refund_amount',
  'refund_count',
  'refund_rate',
] as const;
export type KpiCompareMetric = (typeof KPI_COMPARE_METRICS)[number];
export const KPI_COMPARE_DIMENSIONS = ['total', 'time', 'method', 'brand', 'weekday', 'hour'] as const;
export type KpiCompareDimension = (typeof KPI_COMPARE_DIMENSIONS)[number];
/** Metrics that are money (minor units), counts or rates: tells the web app how to print a value. */
export const KPI_METRIC_KIND: Record<KpiCompareMetric, 'money' | 'count' | 'rate'> = {
  gross: 'money',
  net: 'money',
  fees: 'money',
  approved: 'count',
  rejected: 'count',
  approval_rate: 'rate',
  average_ticket: 'money',
  refund_amount: 'money',
  refund_count: 'count',
  refund_rate: 'rate',
};
/** Which way is an improvement, for the colour of a delta. */
export const KPI_METRIC_BETTER: Record<KpiCompareMetric, 'up' | 'down' | 'none'> = {
  gross: 'up',
  net: 'up',
  fees: 'down',
  approved: 'up',
  rejected: 'down',
  approval_rate: 'up',
  average_ticket: 'up',
  refund_amount: 'down',
  refund_count: 'down',
  refund_rate: 'down',
};
export const KpiCompareQuerySchema = z
  .object({
    ...filterShape,
    metric: z.enum(KPI_COMPARE_METRICS).default('gross'),
    dimension: z.enum(KPI_COMPARE_DIMENSIONS).default('time'),
  })
  .strict()
  .superRefine(checkFilters);
export type KpiCompareQuery = z.infer<typeof KpiCompareQuerySchema>;

// ── responses ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const int = z.number().int();
const nn = int.min(0);
const dayKey = z.string().regex(DAY_RE);
const windowSchema = z.object({ from: dayKey, to: dayKey, days: nn });

export const KpiReportMetaSchema = z.object({
  topic: z.enum(KPI_REPORT_TOPICS),
  mode: ModeSchema,
  currency: CurrencySchema,
  /** The zone actually used (the requested one, or "UTC" when it was unknown). */
  timeZone: z.string(),
  /** The bucket size actually used for the series. */
  bucket: z.enum(['day', 'week', 'month']),
  generatedAt: z.string(),
  period: windowSchema,
  /** null when no comparison was asked for. */
  comparison: z.object({ mode: z.enum(KPI_COMPARE_MODES), period: windowSchema }).nullable(),
  /** The filters the report really applied (a topic ignores a filter that makes no sense for it, and says so). */
  applied: z.array(z.enum(['method', 'brand', 'status', 'amount'])),
  /** Filters that were asked for but do not apply to this topic. */
  ignored: z.array(z.enum(['method', 'brand', 'status', 'amount'])),
});
export type KpiReportMeta = z.infer<typeof KpiReportMetaSchema>;

const sales = z.object({ gross: nn, fees: nn, approved: nn, rejected: nn });
const point = <T extends z.ZodRawShape>(extra: T) => z.object({ date: dayKey, ...extra });
const keyed = <T extends z.ZodRawShape>(shape: T) => z.object({ key: z.string(), ...shape });
const withPrev = <T extends z.ZodRawShape>(shape: T) => keyed({ ...shape, previous: z.object(shape).nullable() });

export const KpiSalesReportSchema = z.object({
  meta: KpiReportMetaSchema,
  totals: z.object({ current: sales, previous: sales.nullable() }),
  series: z.array(point(sales.shape)),
  compareSeries: z.array(point(sales.shape)).nullable(),
  byMethod: z.array(withPrev(sales.shape)),
  byBrand: z.array(withPrev(sales.shape)),
  /** Approved payments by amount band (edges = KPI_TICKET_EDGES, the last band is open-ended). */
  ticketBands: z.array(z.object({ from: nn, to: nn.nullable(), count: nn, gross: nn })),
  weekdays: z.array(z.object({ weekday: int.min(0).max(6), gross: nn, approved: nn })).length(7),
  hours: z.array(z.object({ hour: int.min(0).max(23), gross: nn, approved: nn })).length(24),
});
export type KpiSalesReport = z.infer<typeof KpiSalesReportSchema>;

const approval = z.object({ approved: nn, rejected: nn });
export const KpiPaymentsReportSchema = z.object({
  meta: KpiReportMetaSchema,
  totals: z.object({ current: approval, previous: approval.nullable() }),
  series: z.array(point(approval.shape)),
  compareSeries: z.array(point(approval.shape)).nullable(),
  reasons: z.array(z.object({ reason: z.enum(KPI_DECLINE_REASONS), count: nn, amount: nn, previousCount: nn.nullable() })),
  byMethod: z.array(withPrev(approval.shape)),
  byBrand: z.array(withPrev(approval.shape)),
  /** Checkout links created in the period and what became of them (only the amount filter applies). */
  funnel: z.object({
    created: nn,
    open: nn,
    expired: nn,
    /** Links that reached a payment attempt (its outcome is `approved` or `rejected`). */
    attempted: nn,
    approved: nn,
    rejected: nn,
    previous: z.object({ created: nn, attempted: nn, approved: nn }).nullable(),
  }),
});
export type KpiPaymentsReport = z.infer<typeof KpiPaymentsReportSchema>;

const refundTotals = z.object({
  count: nn,
  amount: nn,
  full: nn,
  partial: nn,
  gross: nn,
  averageHoursToRefund: z.number().min(0).nullable(),
});
export const KpiRefundsReportSchema = z.object({
  meta: KpiReportMetaSchema,
  totals: z.object({ current: refundTotals, previous: refundTotals.nullable() }),
  series: z.array(point({ count: nn, amount: nn })),
  compareSeries: z.array(point({ count: nn, amount: nn })).nullable(),
  byMethod: z.array(withPrev({ count: nn, amount: nn })),
  byBrand: z.array(withPrev({ count: nn, amount: nn })),
  /** Refund events by time since the payment: KPI_REFUND_BAND_HOURS edges, then "longer". */
  timeToRefund: z.array(z.object({ upToHours: nn.nullable(), count: nn })).length(KPI_REFUND_BAND_HOURS.length + 1),
});
export type KpiRefundsReport = z.infer<typeof KpiRefundsReportSchema>;

const customerTotals = z.object({
  unique: nn,
  new: nn,
  returning: nn,
  repeat: nn,
  payments: nn,
  withoutCustomer: nn,
  revenue: nn,
});
export const KpiCustomersReportSchema = z.object({
  meta: KpiReportMetaSchema,
  totals: z.object({ current: customerTotals, previous: customerTotals.nullable() }),
  series: z.array(point({ active: nn, new: nn })),
  compareSeries: z.array(point({ active: nn, new: nn })).nullable(),
  frequency: z.array(z.object({ key: z.enum(KPI_FREQUENCY_KEYS), customers: nn })).length(KPI_FREQUENCY_KEYS.length),
  /** Share of the volume that comes from the 10 biggest customers / the biggest 10 %. null while there is too little data. */
  concentration: z.object({ top10: z.number().min(0).max(1), topTenPercent: z.number().min(0).max(1) }).nullable(),
});
export type KpiCustomersReport = z.infer<typeof KpiCustomersReportSchema>;

const payoutTotals = z.object({
  count: nn,
  gross: nn,
  /** Withdrawal fees in US cents (the fee is always charged in dollars). */
  fee: nn,
  /** USDT sent or to be sent, in cents. */
  usdt: nn,
  paidCount: nn,
  paidUsdt: nn,
  /** Gross still waiting (pending or on its way). */
  pendingGross: nn,
  averageHoursToPaid: z.number().min(0).nullable(),
});
export const KpiPayoutsReportSchema = z.object({
  meta: KpiReportMetaSchema,
  totals: z.object({ current: payoutTotals, previous: payoutTotals.nullable() }),
  byStatus: z.array(z.object({ status: z.enum(PAYOUT_STATUSES), count: nn, gross: nn, usdt: nn })),
  byNetwork: z.array(z.object({ network: z.enum([...PAYOUT_NETWORKS, 'other']), count: nn, gross: nn, fee: nn, usdt: nn })),
  series: z.array(point({ count: nn, gross: nn, usdt: nn })),
  compareSeries: z.array(point({ count: nn, gross: nn, usdt: nn })).nullable(),
  /** Ledger balance at the end of each bucket (money that is available to withdraw, and money still settling). */
  balance: z.object({
    series: z.array(point({ available: int, pending: int })),
    available: int,
    pending: int,
  }),
});
export type KpiPayoutsReport = z.infer<typeof KpiPayoutsReportSchema>;

const feeTotals = z.object({
  fees: nn,
  gross: nn,
  approved: nn,
  /** The part of the fees that is the percentage, the part that is the fixed amount, and what predates rate tracking. */
  percentagePart: nn,
  fixedPart: nn,
  untracked: nn,
});
export const KpiFeesReportSchema = z.object({
  meta: KpiReportMetaSchema,
  totals: z.object({ current: feeTotals, previous: feeTotals.nullable() }),
  series: z.array(point({ fees: nn, gross: nn, approved: nn })),
  compareSeries: z.array(point({ fees: nn, gross: nn, approved: nn })).nullable(),
  byMethod: z.array(withPrev({ fees: nn, gross: nn, approved: nn })),
  /** Withdrawal fees of the period, in US cents (not part of the payment fees above). */
  withdrawals: z.object({ count: nn, fee: nn, previousFee: nn.nullable() }),
});
export type KpiFeesReport = z.infer<typeof KpiFeesReportSchema>;

export const KpiCompareReportSchema = z.object({
  meta: KpiReportMetaSchema,
  metric: z.enum(KPI_COMPARE_METRICS),
  dimension: z.enum(KPI_COMPARE_DIMENSIONS),
  /** One row per key. `a` is the period, `b` the comparison (null without a comparison, or when the key has no data there). */
  rows: z.array(z.object({ key: z.string(), a: z.number().nullable(), b: z.number().nullable(), keyB: z.string().nullable() })),
  totals: z.object({ a: z.number().nullable(), b: z.number().nullable() }),
});
export type KpiCompareReport = z.infer<typeof KpiCompareReportSchema>;

/** Every report schema by topic (the web app picks the schema from the tab it is on). */
export const KPI_REPORT_SCHEMAS = {
  sales: KpiSalesReportSchema,
  payments: KpiPaymentsReportSchema,
  refunds: KpiRefundsReportSchema,
  customers: KpiCustomersReportSchema,
  payouts: KpiPayoutsReportSchema,
  fees: KpiFeesReportSchema,
  compare: KpiCompareReportSchema,
} as const;
