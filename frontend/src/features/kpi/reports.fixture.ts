import {
  KPI_REFUND_BAND_HOURS,
  KPI_TICKET_EDGES,
  KpiCompareReportSchema,
  KpiCustomersReportSchema,
  KpiFeesReportSchema,
  KpiPaymentsReportSchema,
  KpiPayoutsReportSchema,
  KpiRefundsReportSchema,
  KpiSalesReportSchema,
  type KpiReportMeta,
  type KpiReportTopic,
} from '@cashew/shared';

/** Test-only builders of complete KPI topic reports (deterministic: 14 days from 2 March 2026, compared with the 14 days before). Each one is validated by its schema. */
const day = (start: string, i: number) => new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
const days = (start: string, n = 14) => Array.from({ length: n }, (_, i) => day(start, i));
export const CUR = days('2026-03-02');
export const PREV = days('2026-02-16');

export const meta = (topic: KpiReportTopic, over: Partial<KpiReportMeta> = {}): KpiReportMeta => ({
  topic,
  mode: 'test',
  currency: 'USD',
  timeZone: 'Europe/Berlin',
  bucket: 'day',
  generatedAt: '2026-03-15T12:00:00.000Z',
  period: { from: '2026-03-02', to: '2026-03-15', days: 14 },
  comparison: { mode: 'previous', period: { from: '2026-02-16', to: '2026-03-01', days: 14 } },
  applied: [],
  ignored: [],
  ...over,
});

const sales = (i: number, k: number) => ({
  gross: (i % 3) * 10_000 * k,
  fees: (i % 3) * 300 * k,
  approved: (i % 3) * k,
  rejected: i % 5 === 0 ? 1 : 0,
});
export const salesReport = (over: Record<string, unknown> = {}) =>
  KpiSalesReportSchema.parse({
    meta: meta('sales'),
    totals: {
      current: { gross: 140_000, fees: 4_200, approved: 14, rejected: 3 },
      previous: { gross: 100_000, fees: 3_000, approved: 10, rejected: 4 },
    },
    series: CUR.map((date, i) => ({ date, ...sales(i, 2) })),
    compareSeries: PREV.map((date, i) => ({ date, ...sales(i, 1) })),
    byMethod: [
      {
        key: 'card',
        gross: 120_000,
        fees: 3_600,
        approved: 12,
        rejected: 3,
        previous: { gross: 100_000, fees: 3_000, approved: 10, rejected: 4 },
      },
      { key: 'apple_pay', gross: 20_000, fees: 600, approved: 2, rejected: 0, previous: { gross: 0, fees: 0, approved: 0, rejected: 0 } },
    ],
    byBrand: [
      { key: 'visa', gross: 70_000, fees: 2_100, approved: 7, rejected: 2, previous: null },
      { key: 'mastercard', gross: 50_000, fees: 1_500, approved: 5, rejected: 1, previous: null },
    ],
    ticketBands: KPI_TICKET_EDGES.map((from, i) => ({
      from,
      to: i + 1 < KPI_TICKET_EDGES.length ? KPI_TICKET_EDGES[i + 1]! : null,
      count: i === 4 ? 9 : i === 3 ? 5 : 0,
      gross: i === 4 ? 100_000 : i === 3 ? 40_000 : 0,
    })),
    weekdays: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      gross: weekday === 4 ? 50_000 : 15_000,
      approved: weekday === 4 ? 5 : 1,
    })),
    hours: Array.from({ length: 24 }, (_, hour) => ({ hour, gross: hour === 15 ? 60_000 : 1_000, approved: hour === 15 ? 6 : 0 })),
    ...over,
  });
export const emptySales = () =>
  salesReport({
    totals: { current: { gross: 0, fees: 0, approved: 0, rejected: 0 }, previous: { gross: 0, fees: 0, approved: 0, rejected: 0 } },
    series: CUR.map((date) => ({ date, gross: 0, fees: 0, approved: 0, rejected: 0 })),
    compareSeries: PREV.map((date) => ({ date, gross: 0, fees: 0, approved: 0, rejected: 0 })),
    byMethod: [],
    byBrand: [],
    ticketBands: KPI_TICKET_EDGES.map((from, i) => ({
      from,
      to: i + 1 < KPI_TICKET_EDGES.length ? KPI_TICKET_EDGES[i + 1]! : null,
      count: 0,
      gross: 0,
    })),
  });

export const paymentsReport = (over: Record<string, unknown> = {}) =>
  KpiPaymentsReportSchema.parse({
    meta: meta('payments', { applied: [], ignored: [] }),
    totals: { current: { approved: 14, rejected: 3 }, previous: { approved: 10, rejected: 4 } },
    series: CUR.map((date, i) => ({ date, approved: i % 3, rejected: i % 5 === 0 ? 1 : 0 })),
    compareSeries: PREV.map((date, i) => ({ date, approved: i % 3, rejected: i % 4 === 0 ? 1 : 0 })),
    reasons: [
      { reason: 'insufficient_funds', count: 2, amount: 8_000, previousCount: 1 },
      { reason: 'declined', count: 1, amount: 3_000, previousCount: 3 },
    ],
    byMethod: [{ key: 'card', approved: 12, rejected: 3, previous: { approved: 10, rejected: 4 } }],
    byBrand: [{ key: 'visa', approved: 7, rejected: 2, previous: null }],
    funnel: {
      created: 20,
      open: 2,
      expired: 1,
      attempted: 17,
      approved: 14,
      rejected: 3,
      previous: { created: 18, attempted: 14, approved: 10 },
    },
    ...over,
  });

export const refundsReport = (over: Record<string, unknown> = {}) =>
  KpiRefundsReportSchema.parse({
    meta: meta('refunds'),
    totals: {
      current: { count: 3, amount: 12_000, full: 2, partial: 1, gross: 140_000, averageHoursToRefund: 30 },
      previous: { count: 1, amount: 4_000, full: 1, partial: 0, gross: 100_000, averageHoursToRefund: 10 },
    },
    series: CUR.map((date, i) => ({ date, count: i === 5 ? 2 : i === 9 ? 1 : 0, amount: i === 5 ? 8_000 : i === 9 ? 4_000 : 0 })),
    compareSeries: PREV.map((date, i) => ({ date, count: i === 3 ? 1 : 0, amount: i === 3 ? 4_000 : 0 })),
    byMethod: [{ key: 'card', count: 3, amount: 12_000, previous: { count: 1, amount: 4_000 } }],
    byBrand: [{ key: 'visa', count: 3, amount: 12_000, previous: null }],
    timeToRefund: [...KPI_REFUND_BAND_HOURS, null].map((upToHours, i) => ({ upToHours, count: i === 2 ? 3 : 0 })),
    ...over,
  });

export const customersReport = (over: Record<string, unknown> = {}) =>
  KpiCustomersReportSchema.parse({
    meta: meta('customers'),
    totals: {
      current: { unique: 9, new: 6, returning: 3, repeat: 2, payments: 14, withoutCustomer: 1, revenue: 140_000 },
      previous: { unique: 7, new: 5, returning: 2, repeat: 1, payments: 10, withoutCustomer: 0, revenue: 100_000 },
    },
    series: CUR.map((date, i) => ({ date, active: i % 4, new: i % 5 === 0 ? 1 : 0 })),
    compareSeries: PREV.map((date, i) => ({ date, active: i % 3, new: i % 6 === 0 ? 1 : 0 })),
    frequency: [
      { key: '1', customers: 6 },
      { key: '2', customers: 2 },
      { key: '3', customers: 1 },
      { key: '4-5', customers: 0 },
      { key: '6+', customers: 0 },
    ],
    concentration: { top10: 1, topTenPercent: 0.34 },
    ...over,
  });

export const payoutsReport = (over: Record<string, unknown> = {}) =>
  KpiPayoutsReportSchema.parse({
    meta: meta('payouts', { mode: 'live' }),
    totals: {
      current: {
        count: 4,
        gross: 185_000,
        fee: 1_500,
        usdt: 183_500,
        paidCount: 2,
        paidUsdt: 104_500,
        pendingGross: 80_000,
        averageHoursToPaid: 6.5,
      },
      previous: {
        count: 2,
        gross: 90_000,
        fee: 1_000,
        usdt: 89_000,
        paidCount: 2,
        paidUsdt: 89_000,
        pendingGross: 0,
        averageHoursToPaid: 12,
      },
    },
    byStatus: [
      { status: 'pending', count: 1, gross: 50_000, usdt: 49_500 },
      { status: 'in_transit', count: 1, gross: 30_000, usdt: 29_500 },
      { status: 'paid', count: 2, gross: 105_000, usdt: 104_500 },
      { status: 'failed', count: 1, gross: 20_000, usdt: 19_500 },
      { status: 'canceled', count: 0, gross: 0, usdt: 0 },
    ],
    byNetwork: [
      { network: 'tron', count: 2, gross: 130_000, fee: 1_000, usdt: 129_000 },
      { network: 'other', count: 1, gross: 5_000, fee: 0, usdt: 5_000 },
    ],
    series: CUR.map((date, i) => ({ date, count: i === 3 ? 1 : 0, gross: i === 3 ? 100_000 : 0, usdt: i === 3 ? 99_500 : 0 })),
    compareSeries: PREV.map((date, i) => ({ date, count: i === 2 ? 1 : 0, gross: i === 2 ? 90_000 : 0, usdt: i === 2 ? 89_000 : 0 })),
    balance: { series: CUR.map((date, i) => ({ date, available: i * 1_000, pending: 500 })), available: 13_000, pending: 500 },
    ...over,
  });

export const feesReport = (over: Record<string, unknown> = {}) =>
  KpiFeesReportSchema.parse({
    meta: meta('fees'),
    totals: {
      current: { fees: 4_200, gross: 140_000, approved: 14, percentagePart: 3_500, fixedPart: 400, untracked: 300 },
      previous: { fees: 3_000, gross: 100_000, approved: 10, percentagePart: 2_600, fixedPart: 400, untracked: 0 },
    },
    series: CUR.map((date, i) => ({ date, fees: (i % 3) * 300, gross: (i % 3) * 10_000, approved: i % 3 })),
    compareSeries: PREV.map((date, i) => ({ date, fees: (i % 3) * 200, gross: (i % 3) * 8_000, approved: i % 3 })),
    byMethod: [{ key: 'card', fees: 3_900, gross: 120_000, approved: 12, previous: { fees: 3_000, gross: 100_000, approved: 10 } }],
    withdrawals: { count: 4, fee: 2_000, previousFee: 1_000 },
    ...over,
  });

export const compareReport = (over: Record<string, unknown> = {}) =>
  KpiCompareReportSchema.parse({
    meta: meta('compare'),
    metric: 'gross',
    dimension: 'time',
    rows: CUR.map((key, i) => ({ key, a: (i % 3) * 20_000, b: (i % 3) * 10_000, keyB: PREV[i]! })),
    totals: { a: 140_000, b: 100_000 },
    ...over,
  });

export const REPORT_FIXTURES = {
  sales: salesReport,
  payments: paymentsReport,
  refunds: refundsReport,
  customers: customersReport,
  payouts: payoutsReport,
  fees: feesReport,
  compare: compareReport,
} as const;
