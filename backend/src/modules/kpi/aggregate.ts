import { PAYOUT_STATUSES, type KpiSeriesPoint, type KpiTotals, type PayoutStatus } from '@cashew/shared';
import { payoutStatusAt } from '../payments/payouts.js';
import { HOUR_MS, dayKey, weekdayOf, type BucketPlan, type ZoneClock } from './buckets.js';

/** The report window in the viewer's zone: `days` local days starting at `firstDay`. */
export interface Win {
  clock: ZoneClock;
  firstDay: number;
  days: number;
  plan: BucketPlan;
}

export interface PaymentRow {
  created_at: string;
  amount: number;
  fee: number;
  status: string;
}
export interface RefundRow {
  id: string;
  amount: number;
  created_at: string;
  payment_at: string | null;
}
export interface PayoutRow {
  amount: number;
  status: PayoutStatus;
  mode: 'test' | 'live';
  created_at: string;
  arrival_date: string;
  /** When staff last moved a LIVE withdrawal (its completion time once `paid`). */
  processed_at: string | null;
}

export const emptyTotals = (): KpiTotals => ({
  gross: 0,
  fees: 0,
  approved: 0,
  rejected: 0,
  refundCount: 0,
  refundAmount: 0,
  payoutCount: 0,
  payoutAmount: 0,
});

export function emptySeries(w: Win): KpiSeriesPoint[] {
  return Array.from({ length: w.plan.count }, (_, b) => ({
    date: dayKey(w.plan.startDay(b)),
    gross: 0,
    fees: 0,
    approved: 0,
    rejected: 0,
    refundCount: 0,
    refundAmount: 0,
    payoutCount: 0,
    payoutAmount: 0,
  }));
}

/** Index (0-based) of the local day of an instant inside the window, or -1 when it falls outside. */
const dayIndex = (w: Win, ms: number): number => {
  const i = w.clock.localDay(ms) - w.firstDay;
  return i >= 0 && i < w.days ? i : -1;
};

/**
 * Approved = succeeded or refunded-after-success; rejected = failed. One pass fills the totals, the bucketed series, the weekday and
 * hour distributions, the weekday x hour heatmap and the per-day volume (for the best days), so every view is built from the same rows.
 */
export function aggregatePayments(rows: PaymentRow[], w: Win, totals: KpiTotals, series: KpiSeriesPoint[]) {
  const weekdays = Array.from({ length: 7 }, (_, weekday) => ({ weekday, gross: 0, approved: 0, days: 0 }));
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, gross: 0, approved: 0 }));
  const heatmap = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const perDay = Array.from({ length: w.days }, () => ({ gross: 0, approved: 0 }));
  for (let i = 0; i < w.days; i++) weekdays[weekdayOf(w.firstDay + i)]!.days++;

  for (const r of rows) {
    const ms = Date.parse(r.created_at);
    const i = dayIndex(w, ms);
    if (i < 0) continue;
    const s = series[w.plan.of(i)]!;
    if (r.status === 'failed') {
      totals.rejected++;
      s.rejected++;
      continue;
    }
    const amount = Number(r.amount);
    const fee = Number(r.fee);
    const wd = weekdayOf(w.firstDay + i);
    const h = w.clock.localHour(ms);
    totals.approved++;
    totals.gross += amount;
    totals.fees += fee;
    s.approved++;
    s.gross += amount;
    s.fees += fee;
    weekdays[wd]!.gross += amount;
    weekdays[wd]!.approved++;
    hours[h]!.gross += amount;
    hours[h]!.approved++;
    heatmap[wd]![h]!++;
    perDay[i]!.gross += amount;
    perDay[i]!.approved++;
  }
  const topDays = perDay
    .map((d, i) => ({ date: dayKey(w.firstDay + i), ...d }))
    .filter((d) => d.approved > 0)
    .sort((a, b) => b.gross - a.gross || b.approved - a.approved || (a.date < b.date ? 1 : -1))
    .slice(0, 5);
  return { weekdays, hours, heatmap, topDays };
}

/** Refund events (ledger entries of type refund) of the window; time-to-refund needs the original payment's time. */
export function aggregateRefunds(rows: RefundRow[], w: Win, totals: KpiTotals, series: KpiSeriesPoint[]) {
  let hours = 0;
  let timed = 0;
  const inWindow: RefundRow[] = [];
  for (const r of rows) {
    const ms = Date.parse(r.created_at);
    const i = dayIndex(w, ms);
    if (i < 0) continue;
    const s = series[w.plan.of(i)]!;
    const amount = Number(r.amount);
    totals.refundCount++;
    totals.refundAmount += amount;
    s.refundCount++;
    s.refundAmount += amount;
    inWindow.push(r);
    if (r.payment_at) {
      hours += Math.max(0, ms - Date.parse(r.payment_at)) / HOUR_MS;
      timed++;
    }
  }
  const largest = inWindow
    .sort((a, b) => b.amount - a.amount || (a.created_at < b.created_at ? 1 : -1))
    .slice(0, 5)
    .map((r) => ({ id: r.id, amount: Number(r.amount), createdAt: r.created_at }));
  return { averageHoursToRefund: timed ? hours / timed : null, largest };
}

const PAYOUT_ORDER = PAYOUT_STATUSES;

/**
 * `rows` cover the previous AND the current window. Status is the effective status at `nowMs` (still-moving payouts are resolved by
 * elapsed time exactly as the payouts list does, without writing). "Paid out" counts payouts with status paid, by request date.
 */
export function aggregatePayouts(
  rows: PayoutRow[],
  w: Win,
  startMs: number,
  nowMs: number,
  current: KpiTotals,
  previous: KpiTotals,
  series: KpiSeriesPoint[],
) {
  const by = new Map(PAYOUT_ORDER.map((s) => [s, { status: s, count: 0, amount: 0 }]));
  const times: number[] = [];
  let paidHours = 0;
  let paid = 0;
  for (const r of rows) {
    const created = Date.parse(r.created_at);
    const status = payoutStatusAt(r, nowMs); // test: the simulated clock; live: exactly what is stored
    const amount = Number(r.amount);
    if (created < startMs) {
      if (status === 'paid') {
        previous.payoutCount++;
        previous.payoutAmount += amount;
      }
      continue;
    }
    const i = dayIndex(w, created);
    if (i < 0) continue;
    const slot = by.get(status as (typeof PAYOUT_ORDER)[number]);
    if (slot) {
      slot.count++;
      slot.amount += amount;
    }
    if (status === 'failed' || status === 'canceled') continue;
    times.push(created);
    const s = series[w.plan.of(i)]!;
    s.payoutCount++;
    s.payoutAmount += amount;
    if (status === 'paid') {
      current.payoutCount++;
      current.payoutAmount += amount;
      // how long it took: the simulated arrival for a test payout, the moment staff completed it for a live one
      paidHours += Math.max(0, Date.parse(r.mode === 'live' ? (r.processed_at ?? r.arrival_date) : r.arrival_date) - created) / HOUR_MS;
      paid++;
    }
  }
  times.sort((a, b) => a - b);
  const gaps = times.slice(1).map((t, i) => t - times[i]!);
  return {
    byStatus: [...by.values()],
    averageHoursToPaid: paid ? paidHours / paid : null,
    averageDaysBetween: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length / (HOUR_MS * 24) : null,
  };
}
