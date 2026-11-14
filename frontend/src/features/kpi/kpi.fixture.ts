import type { KpiReport, KpiTotals } from '@cashew/shared';

/** Test-only builder of a complete KPI report (deterministic: 30 daily points ending 2026-03-15, a busy Friday afternoon). */
export const totals = (over: Partial<KpiTotals> = {}): KpiTotals => ({
  gross: 0,
  fees: 0,
  approved: 0,
  rejected: 0,
  refundCount: 0,
  refundAmount: 0,
  payoutCount: 0,
  payoutAmount: 0,
  ...over,
});

const day = (i: number) => new Date(Date.UTC(2026, 1, 14 + i)).toISOString().slice(0, 10);

export function makeReport(over: Partial<KpiReport> = {}): KpiReport {
  const days = over.days ?? 30;
  const series = Array.from({ length: days }, (_, i) => {
    const approved = i % 7 === 4 ? 6 : 2;
    return {
      date: day(i),
      gross: approved * 5_000,
      fees: approved * 175,
      approved,
      rejected: i % 5 === 0 ? 1 : 0,
      refundCount: i === 10 ? 1 : 0,
      refundAmount: i === 10 ? 4_000 : 0,
      payoutCount: i === 20 ? 1 : 0,
      payoutAmount: i === 20 ? 50_000 : 0,
    };
  });
  const heatmap = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  heatmap[4]![15] = 20;
  heatmap[4]![16] = 12;
  heatmap[1]![10] = 5;
  const sum = series.reduce((a, s) => a + s.approved, 0);
  const gross = series.reduce((a, s) => a + s.gross, 0);
  return {
    mode: 'test',
    currency: 'USD',
    days,
    timeZone: 'Europe/Berlin',
    granularity: 'day',
    generatedAt: '2026-03-15T12:00:00.000Z',
    period: { from: day(0), to: day(days - 1) },
    previousPeriod: { from: '2026-01-15', to: '2026-02-13' },
    totals: {
      current: totals({
        gross,
        fees: sum * 175,
        approved: sum,
        rejected: 6,
        refundCount: 1,
        refundAmount: 4_000,
        payoutCount: 1,
        payoutAmount: 50_000,
      }),
      previous: totals({ gross: 100_000, fees: 3_500, approved: 20, rejected: 1, refundCount: 2, refundAmount: 9_000 }),
    },
    series,
    weekdays: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      gross: weekday === 4 ? 150_000 : 30_000,
      approved: weekday === 4 ? 30 : 6,
      days: weekday < 2 ? 5 : 4,
    })),
    hours: Array.from({ length: 24 }, (_, hour) => ({
      hour,
      gross: hour === 15 ? 100_000 : 1_000,
      approved: hour === 15 ? 20 : hour === 16 ? 12 : 1,
    })),
    heatmap,
    topDays: [
      { date: '2026-03-13', gross: 60_000, approved: 12 },
      { date: '2026-03-06', gross: 45_000, approved: 9 },
    ],
    declines: {
      reasons: [
        { reason: 'declined', count: 4, amount: 20_000 },
        { reason: 'insufficient_funds', count: 2, amount: 8_000 },
      ],
      brands: [
        { brand: 'visa', approved: 60, rejected: 3, approvedAmount: 300_000, rejectedAmount: 15_000 },
        { brand: 'mastercard', approved: 40, rejected: 3, approvedAmount: 200_000, rejectedAmount: 13_000 },
        { brand: 'other', approved: 6, rejected: 0, approvedAmount: 30_000, rejectedAmount: 0 },
      ],
    },
    refunds: { averageHoursToRefund: 30, largest: [{ id: 'pay_refunded_1', amount: 4_000, createdAt: '2026-02-24T10:00:00.000Z' }] },
    payouts: {
      byStatus: [
        { status: 'pending', count: 0, amount: 0 },
        { status: 'in_transit', count: 0, amount: 0 },
        { status: 'paid', count: 1, amount: 50_000 },
        { status: 'failed', count: 0, amount: 0 },
        { status: 'canceled', count: 0, amount: 0 },
      ],
      averageHoursToPaid: 48,
      averageDaysBetween: null,
      available: 120_000,
      notSettled: 30_000,
      upcoming: [{ date: '2026-03-16', amount: 30_000 }],
    },
    customers: { unique: 20, repeat: 5, payments: 40 },
    insights: [
      { id: 'volume-change', tone: 'positive', text: 'Sales volume is up 25.0% vs the previous period.' },
      { id: 'approval-change', tone: 'negative', text: 'Approval rate fell 3.2 pts vs the previous period (90.9% now).' },
    ],
    ...over,
  };
}

/** A report for an account with no activity at all (what the API returns for a new account). */
export function emptyReport(over: Partial<KpiReport> = {}): KpiReport {
  const base = makeReport();
  return makeReport({
    totals: { current: totals(), previous: totals() },
    series: base.series.map((s) => ({
      ...s,
      gross: 0,
      fees: 0,
      approved: 0,
      rejected: 0,
      refundCount: 0,
      refundAmount: 0,
      payoutCount: 0,
      payoutAmount: 0,
    })),
    weekdays: base.weekdays.map((d) => ({ ...d, gross: 0, approved: 0 })),
    hours: base.hours.map((h) => ({ ...h, gross: 0, approved: 0 })),
    heatmap: Array.from({ length: 7 }, () => new Array<number>(24).fill(0)),
    topDays: [],
    declines: { reasons: [], brands: [] },
    refunds: { averageHoursToRefund: null, largest: [] },
    payouts: {
      ...base.payouts,
      byStatus: base.payouts.byStatus.map((s) => ({ ...s, count: 0, amount: 0 })),
      averageHoursToPaid: null,
      available: 0,
      notSettled: 0,
      upcoming: [],
    },
    customers: { unique: 0, repeat: 0, payments: 0 },
    insights: [],
    ...over,
  });
}
