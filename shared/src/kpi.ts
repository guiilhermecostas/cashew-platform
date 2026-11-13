import { z } from 'zod';
import { CurrencySchema } from './payments.js';
import { CARD_BRANDS, ModeSchema, PAYOUT_STATUSES } from './enums.js';

/**
 * KPI dashboard contract (`GET /api/kpi`). Dashboard-internal: this is NOT part of the public `/v1` merchant API.
 * Every amount is an integer in minor units of the requested currency; every share/rate is derived from integers with the helpers
 * below so the API (insights) and the web app (cards, deltas) can never disagree on a formula. See docs/kpi.md.
 */

/** Period presets. `key` is what the web app puts in its URL; `days` is what the API receives. */
export const KPI_RANGES = [
  { key: '7d', days: 7, label: '7 days' },
  { key: '30d', days: 30, label: '30 days' },
  { key: '90d', days: 90, label: '90 days' },
  { key: '12m', days: 365, label: '12 months' },
] as const;
export const KPI_DAYS = [7, 30, 90, 365] as const;
export type KpiDays = (typeof KPI_DAYS)[number];
export const KPI_DEFAULT_DAYS: KpiDays = 30;

/** Largest window a client may ask for (the previous period of the same length is read on top of it). */
export const KPI_MAX_DAYS = 365;
/** Longest accepted IANA zone name. */
export const KPI_TZ_MAX = 64;
/** Shape of an IANA zone name ("UTC", "Europe/Berlin", "America/Argentina/Buenos_Aires", "Etc/GMT+3"). Whether it EXISTS is decided server-side. */
export const KPI_TZ_PATTERN = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/;

/**
 * Query of `GET /api/kpi`. The account is never a parameter: it comes from the session. `mode` follows the header's Test/Live switch
 * exactly like the Home overview (live is refused until KYC is approved). `tz` is the viewer's IANA time zone (unknown zones fall back to UTC).
 */
export const KpiQuerySchema = z
  .object({
    mode: ModeSchema.default('test'),
    days: z.coerce
      .number()
      .int()
      .refine((d) => (KPI_DAYS as readonly number[]).includes(d), 'Choose 7, 30, 90 or 365 days.')
      .default(KPI_DEFAULT_DAYS),
    currency: CurrencySchema.default('USD'),
    tz: z.string().max(KPI_TZ_MAX).regex(KPI_TZ_PATTERN, 'Not a valid time zone.').default('UTC'),
  })
  .strict();
export type KpiQuery = z.infer<typeof KpiQuerySchema>;

/** Neutral, merchant-facing decline reasons. Raw processor/issuer codes are mapped to one of these on the server and never leave it. */
export const KPI_DECLINE_REASONS = [
  'declined',
  'insufficient_funds',
  'expired_card',
  'incorrect_cvc',
  'incorrect_number',
  'suspected_fraud',
  'processing_error',
  'other',
] as const;
export type KpiDeclineReason = (typeof KPI_DECLINE_REASONS)[number];
export const KPI_DECLINE_LABELS: Record<KpiDeclineReason, string> = {
  declined: 'Declined by the card issuer',
  insufficient_funds: 'Insufficient funds',
  expired_card: 'Expired card',
  incorrect_cvc: 'Incorrect security code',
  incorrect_number: 'Incorrect card number',
  suspected_fraud: 'Flagged as high risk',
  processing_error: 'Temporary processing error',
  other: 'Other reasons',
};

export const KPI_BRANDS = [...CARD_BRANDS, 'other'] as const;
export type KpiBrand = (typeof KPI_BRANDS)[number];

/** Monday-first, matching the `weekdays` array (index 0 = Monday). */
export const KPI_WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const KPI_WEEKDAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const int = z.number().int();
const intNN = z.number().int().min(0);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Raw sums for one window. Everything else (net, rates, average ticket) is derived with `kpiRatios`. */
export const KpiTotalsSchema = z.object({
  /** Volume of approved payments (succeeded + refunded-after-success), before refunds. */
  gross: intNN,
  /** Processing fees on those payments. */
  fees: intNN,
  approved: intNN,
  rejected: intNN,
  /** Refund events booked in the window (a partial refund counts once) and their total amount. */
  refundCount: intNN,
  refundAmount: intNN,
  /** Payouts that reached the bank (status paid), by request date. */
  payoutCount: intNN,
  payoutAmount: intNN,
});
export type KpiTotals = z.infer<typeof KpiTotalsSchema>;

export const KpiSeriesPointSchema = z.object({
  /** First local day of the bucket (YYYY-MM-DD). */
  date: day,
  gross: intNN,
  fees: intNN,
  approved: intNN,
  rejected: intNN,
  refundCount: intNN,
  refundAmount: intNN,
  /** Payouts requested in the bucket that did not fail. */
  payoutCount: intNN,
  payoutAmount: intNN,
});
export type KpiSeriesPoint = z.infer<typeof KpiSeriesPointSchema>;

export const KpiInsightSchema = z.object({
  id: z.string(),
  tone: z.enum(['positive', 'negative', 'neutral']),
  text: z.string(),
});
export type KpiInsight = z.infer<typeof KpiInsightSchema>;

export const KpiReportSchema = z.object({
  mode: ModeSchema,
  currency: CurrencySchema,
  days: int,
  /** The zone actually used (the requested one, or "UTC" when it was unknown). */
  timeZone: z.string(),
  granularity: z.enum(['day', 'week']),
  generatedAt: z.string(),
  period: z.object({ from: day, to: day }),
  previousPeriod: z.object({ from: day, to: day }),
  totals: z.object({ current: KpiTotalsSchema, previous: KpiTotalsSchema }),
  /** One point per bucket (day, or 7-day block when granularity is "week"), oldest first. */
  series: z.array(KpiSeriesPointSchema),
  /** Approved payments by weekday, Monday first; `days` = how many such weekdays fall in the window (for averages). */
  weekdays: z.array(z.object({ weekday: int.min(0).max(6), gross: intNN, approved: intNN, days: intNN })).length(7),
  /** Approved payments by hour of the local day (0-23). */
  hours: z.array(z.object({ hour: int.min(0).max(23), gross: intNN, approved: intNN })).length(24),
  /** Approved payments, weekday (Monday first) x hour. Cell sums equal `totals.current.approved`. */
  heatmap: z.array(z.array(intNN).length(24)).length(7),
  topDays: z.array(z.object({ date: day, gross: intNN, approved: intNN })).max(5),
  declines: z.object({
    reasons: z.array(z.object({ reason: z.enum(KPI_DECLINE_REASONS), count: intNN, amount: intNN })),
    brands: z.array(
      z.object({
        brand: z.enum(KPI_BRANDS),
        approved: intNN,
        rejected: intNN,
        approvedAmount: intNN,
        rejectedAmount: intNN,
      }),
    ),
  }),
  refunds: z.object({
    averageHoursToRefund: z.number().min(0).nullable(),
    largest: z.array(z.object({ id: z.string(), amount: intNN, createdAt: z.string() })).max(5),
  }),
  payouts: z.object({
    byStatus: z.array(z.object({ status: z.enum(PAYOUT_STATUSES), count: intNN, amount: intNN })).length(PAYOUT_STATUSES.length),
    averageHoursToPaid: z.number().min(0).nullable(),
    averageDaysBetween: z.number().min(0).nullable(),
    /** Ledger balances right now (reused from the balances module). */
    available: int,
    notSettled: int,
    /** Funds that become available in the next 7 local days (from the ledger), oldest first. */
    upcoming: z.array(z.object({ date: day, amount: int })),
  }),
  customers: z.object({
    /** Distinct paying customers (e-mails compared case-insensitively, computed on the server; never returned). */
    unique: intNN,
    repeat: intNN,
    /** Approved payments that carry a customer. */
    payments: intNN,
  }),
  insights: z.array(KpiInsightSchema).max(6),
});
export type KpiReport = z.infer<typeof KpiReportSchema>;

// ── shared formulas ───────────────────────────────────────────────────────────

/** `n / d`, or null when there is nothing to divide by (rendered as "—"). */
export const safeRatio = (n: number, d: number): number | null => (d > 0 ? n / d : null);

export interface KpiRatios {
  /** gross − fees */
  net: number;
  /** approved / (approved + rejected), 0..1 */
  approvalRate: number | null;
  /** gross / approved, minor units (rounded) */
  averageTicket: number | null;
  /** refunded amount / gross, 0..1 (can exceed 1 when refunds relate to earlier periods) */
  refundRate: number | null;
}
export function kpiRatios(t: KpiTotals): KpiRatios {
  return {
    net: t.gross - t.fees,
    approvalRate: safeRatio(t.approved, t.approved + t.rejected),
    averageTicket: t.approved > 0 ? Math.round(t.gross / t.approved) : null,
    refundRate: safeRatio(t.refundAmount, t.gross),
  };
}

/** Relative change in percent, or null when the previous value is 0 (nothing to compare with). */
export function percentChange(current: number, previous: number): number | null {
  return previous > 0 ? ((current - previous) / previous) * 100 : null;
}

/** Customers only make sense with a few payments behind them. */
export const KPI_MIN_CUSTOMER_PAYMENTS = 5;
