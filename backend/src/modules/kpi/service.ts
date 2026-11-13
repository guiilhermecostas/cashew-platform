import type { KpiQuery, KpiReport } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { balancesFor } from '../payments/ledger.js';
import { aggregatePayments, aggregatePayouts, aggregateRefunds, emptySeries, emptyTotals, type Win } from './aggregate.js';
import { createZoneClock, dayKey, granularityFor, planBuckets } from './buckets.js';
import { buildInsights } from './insights.js';
import {
  brandSplit,
  customerCounts,
  declineReasons,
  paymentRows,
  payoutRows,
  previousTotals,
  refundRows,
  upcomingSettlements,
  type Range,
  type Scope,
} from './queries.js';

/** Upcoming settlements look this many local days ahead (today included). */
const UPCOMING_DAYS = 7;

/**
 * Builds the KPI report of one account for the last `days` LOCAL days of the viewer's time zone (today included) and the equal-length
 * window before it. `accountId` is always the session's; `now` is injectable so tests never depend on the real clock.
 * Pure orchestration: SQL lives in queries.ts, the maths in aggregate.ts / insights.ts / buckets.ts.
 */
export async function buildKpiReport(ctx: Ctx, accountId: string, q: KpiQuery, now: Date = new Date()): Promise<KpiReport> {
  const { db } = ctx;
  const nowMs = now.getTime();
  const scope: Scope = { accountId, mode: q.mode, currency: q.currency };

  const clock = createZoneClock(q.tz);
  const today = clock.localDay(nowMs);
  const firstDay = today - q.days + 1;
  const prevFirstDay = firstDay - q.days;
  const startMs = clock.dayStartUtc(firstDay);
  const range: Range = { from: new Date(startMs).toISOString(), to: new Date(clock.dayStartUtc(today + 1)).toISOString() };
  const prevRange: Range = { from: new Date(clock.dayStartUtc(prevFirstDay)).toISOString(), to: range.from };
  const win: Win = { clock, firstDay, days: q.days, plan: planBuckets(firstDay, q.days, granularityFor(q.days)) };

  const current = emptyTotals();
  const previous = emptyTotals();
  const series = emptySeries(win);

  const dist = aggregatePayments(await paymentRows(db, scope, range), win, current, series);
  await previousTotals(db, scope, prevRange, previous);
  const refunds = aggregateRefunds(await refundRows(db, scope, range), win, current, series);
  const payouts = aggregatePayouts(
    await payoutRows(db, scope, { from: prevRange.from, to: range.to }),
    win,
    startMs,
    nowMs,
    current,
    previous,
    series,
  );

  const balance = (await balancesFor(db, accountId, q.mode, now)).find((b) => b.currency === q.currency);
  const upcoming = new Map<string, number>();
  const horizon = new Date(clock.dayStartUtc(today + UPCOMING_DAYS)).toISOString();
  for (const x of await upcomingSettlements(db, scope, now.toISOString(), horizon)) {
    const key = dayKey(clock.localDay(Date.parse(`${x.hour}:00:00.000Z`)));
    upcoming.set(key, (upcoming.get(key) ?? 0) + Number(x.amount));
  }

  const declines = { reasons: await declineReasons(db, scope, range), brands: await brandSplit(db, scope, range) };
  const customers = await customerCounts(db, scope, range);

  const report: Omit<KpiReport, 'insights'> = {
    mode: q.mode,
    currency: q.currency,
    days: q.days,
    timeZone: clock.timeZone,
    granularity: win.plan.granularity,
    generatedAt: now.toISOString(),
    period: { from: dayKey(firstDay), to: dayKey(today) },
    previousPeriod: { from: dayKey(prevFirstDay), to: dayKey(firstDay - 1) },
    totals: { current, previous },
    series,
    weekdays: dist.weekdays,
    hours: dist.hours,
    heatmap: dist.heatmap,
    topDays: dist.topDays,
    declines,
    refunds,
    payouts: {
      ...payouts,
      available: Number(balance?.available ?? 0),
      notSettled: Number(balance?.pending ?? 0),
      upcoming: [...upcoming].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, amount]) => ({ date, amount })),
    },
    customers,
  };
  return { ...report, insights: buildInsights(report) };
}
