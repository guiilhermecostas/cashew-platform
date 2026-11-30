import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KPI_REPORT_SCHEMAS, KpiCompareQuerySchema, KpiReportQuerySchema, type KpiReportQuery } from '@cashew/shared';
import {
  compareReport,
  customersReport,
  feesReport,
  paymentsReport,
  payoutsReport,
  refundsReport,
  salesReport,
} from '../src/modules/kpi/reports/topics.js';
import { makeApp, signedUp, type TestCtx } from './helpers.js';
import { pay, payout, payoutDebit, refund, session } from './kpi-fixture.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const NOW = new Date('2026-03-15T12:00:00.000Z');
const q = (over: Record<string, unknown> = {}): KpiReportQuery =>
  KpiReportQuerySchema.parse({ from: '2026-03-02', to: '2026-03-15', compare: 'none', tz: 'UTC', ...over });

async function seed() {
  const { session: s } = await signedUp(t);
  const a = s.account.id as string;
  // current window 2026-03-02 .. 2026-03-15 (UTC)
  const p1 = await pay(t, a, { at: '2026-03-02T10:00:00.000Z', amount: 10_000, fee: 300, email: 'a@x.test', bps: 290, fixed: 30 });
  const p2 = await pay(t, a, {
    at: '2026-03-02T15:00:00.000Z',
    amount: 5_000,
    status: 'failed',
    code: 'insufficient_funds',
    email: 'b@x.test',
  });
  await pay(t, a, {
    at: '2026-03-03T09:00:00.000Z',
    amount: 20_000,
    fee: 600,
    brand: 'mastercard',
    email: 'a@x.test',
    bps: 290,
    fixed: 30,
  });
  await pay(t, a, { at: '2026-03-04T23:30:00.000Z', amount: 4_000, fee: 120, brand: null, email: 'c@x.test' });
  const full = await pay(t, a, { at: '2026-03-09T12:00:00.000Z', amount: 15_000, fee: 450, status: 'refunded', email: 'd@x.test' });
  await refund(t, a, full, 15_000, '2026-03-10T12:00:00.000Z');
  const part = await pay(t, a, { at: '2026-03-10T12:00:00.000Z', amount: 8_000, fee: 240, email: 'A@X.test ' });
  await refund(t, a, part, 2_000, '2026-03-11T18:00:00.000Z');
  // out of scope: another currency, live mode
  await pay(t, a, { at: '2026-03-03T10:00:00.000Z', amount: 7_000, currency: 'EUR' });
  await pay(t, a, { at: '2026-03-03T10:00:00.000Z', amount: 99_000, mode: 'live' });
  // previous window 2026-02-16 .. 2026-03-01
  await pay(t, a, { at: '2026-02-20T10:00:00.000Z', amount: 6_000, fee: 180, email: 'z@x.test' });
  await pay(t, a, { at: '2026-02-21T10:00:00.000Z', amount: 3_000, status: 'failed', code: 'expired_card' });
  // before both windows: makes d@ a RETURNING customer in the current one
  await pay(t, a, { at: '2026-01-10T10:00:00.000Z', amount: 1_000, fee: 30, email: 'd@x.test' });
  // checkout links: two reached an attempt (one approved, one declined), one is open, one expired, one is open but lapsed
  await session(t, a, { at: '2026-03-02T09:00:00.000Z', status: 'completed', id: p1 });
  await session(t, a, { at: '2026-03-02T14:00:00.000Z', status: 'completed', id: p2 });
  await session(t, a, { at: '2026-03-14T09:00:00.000Z', status: 'open', expires: '2026-03-16T09:00:00.000Z' });
  await session(t, a, { at: '2026-03-13T09:00:00.000Z', status: 'expired' });
  await session(t, a, { at: '2026-03-12T09:00:00.000Z', status: 'open', expires: '2026-03-13T09:00:00.000Z' });
  return a;
}

describe('sales report', () => {
  it('totals, daily series, methods, brands, bands, weekdays and hours match the hand-computed fixture', async () => {
    const a = await seed();
    const r = await salesReport(t.db, a, q({ compare: 'previous' }), NOW);
    expect(() => KPI_REPORT_SCHEMAS.sales.parse(r)).not.toThrow();
    expect(r.meta.bucket).toBe('day');
    expect(r.meta.period).toEqual({ from: '2026-03-02', to: '2026-03-15', days: 14 });
    expect(r.meta.comparison).toEqual({ mode: 'previous', period: { from: '2026-02-16', to: '2026-03-01', days: 14 } });
    // approved: 10_000 + 20_000 + 4_000 + 15_000 (refunded later still counts) + 8_000
    expect(r.totals.current).toEqual({ gross: 57_000, fees: 1_710, approved: 5, rejected: 1 });
    expect(r.totals.previous).toEqual({ gross: 6_000, fees: 180, approved: 1, rejected: 1 });
    expect(r.series).toHaveLength(14);
    expect(r.series[0]).toEqual({ date: '2026-03-02', gross: 10_000, fees: 300, approved: 1, rejected: 1 });
    expect(r.series[1]).toEqual({ date: '2026-03-03', gross: 20_000, fees: 600, approved: 1, rejected: 0 });
    expect(r.series[13]).toEqual({ date: '2026-03-15', gross: 0, fees: 0, approved: 0, rejected: 0 }); // an empty day is a real zero
    expect(r.compareSeries).toHaveLength(14);
    expect(r.series.reduce((x, p) => x + p.gross, 0)).toBe(r.totals.current.gross);
    expect(r.byMethod.map((m) => [m.key, m.gross])).toEqual([
      ['card', 53_000],
      ['apple_pay', 4_000],
    ]);
    expect(r.byMethod[0]!.previous).toEqual({ gross: 6_000, fees: 180, approved: 1, rejected: 1 });
    expect(r.byBrand.map((m) => m.key)).toEqual(['visa', 'mastercard', 'other']);
    // 4_000 → [25, 50); 8_000 → [50, 100); 10_000, 15_000 and 20_000 → [100, 250)
    expect(r.ticketBands.map((b) => b.count)).toEqual([0, 0, 1, 1, 3, 0, 0, 0]);
    expect(r.ticketBands.reduce((x, b) => x + b.count, 0)).toBe(5);
    expect(r.ticketBands.at(-1)).toEqual({ from: 100_000, to: null, count: 0, gross: 0 });
    expect(r.weekdays.reduce((x, d) => x + d.approved, 0)).toBe(5);
    expect(r.hours[10]).toEqual({ hour: 10, gross: 10_000, approved: 1 });
    expect(r.hours.reduce((x, h) => x + h.gross, 0)).toBe(57_000);
  });

  it('is empty and well-formed for an account with no data', async () => {
    const { session: s } = await signedUp(t);
    const r = await salesReport(t.db, s.account.id, q(), NOW);
    expect(r.totals.current).toEqual({ gross: 0, fees: 0, approved: 0, rejected: 0 });
    expect(r.series.every((p) => p.gross === 0)).toBe(true);
    expect(r.byMethod).toEqual([]);
    expect(r.compareSeries).toBeNull();
  });
});

describe('payments & approval report', () => {
  it('approval counts, decline reasons (with the previous period), methods and the checkout funnel', async () => {
    const a = await seed();
    const r = await paymentsReport(t.db, a, q({ compare: 'previous' }), NOW);
    expect(() => KPI_REPORT_SCHEMAS.payments.parse(r)).not.toThrow();
    expect(r.totals).toEqual({ current: { approved: 5, rejected: 1 }, previous: { approved: 1, rejected: 1 } });
    expect(r.series[0]).toEqual({ date: '2026-03-02', approved: 1, rejected: 1 });
    expect(r.reasons).toEqual([
      { reason: 'insufficient_funds', count: 1, amount: 5_000, previousCount: 0 },
      { reason: 'expired_card', count: 0, amount: 0, previousCount: 1 }, // gone this period, still worth showing
    ]);
    expect(r.byMethod.map((m) => [m.key, m.approved, m.rejected])).toEqual([
      ['card', 4, 1],
      ['apple_pay', 1, 0],
    ]);
    expect(r.funnel).toMatchObject({ created: 5, open: 1, expired: 2, attempted: 2, approved: 1, rejected: 1 });
    expect(r.funnel.previous).toEqual({ created: 0, attempted: 0, approved: 0 });
  });

  it('a status filter would hide one of the two outcomes, so it is ignored (and the response says so)', async () => {
    const a = await seed();
    const r = await paymentsReport(t.db, a, q({ status: 'approved', method: 'card' }), NOW);
    expect(r.totals.current).toEqual({ approved: 4, rejected: 1 });
    expect(r.meta.applied).toEqual(['method']);
    expect(r.meta.ignored).toEqual(['status']);
  });
});

describe('refunds report', () => {
  it('counts refund events on the day they were issued: full vs partial, time to refund, by method and brand', async () => {
    const a = await seed();
    const r = await refundsReport(t.db, a, q({ compare: 'previous' }), NOW);
    expect(() => KPI_REPORT_SCHEMAS.refunds.parse(r)).not.toThrow();
    expect(r.totals.current).toEqual({ count: 2, amount: 17_000, full: 1, partial: 1, gross: 57_000, averageHoursToRefund: 27 });
    expect(r.totals.previous).toEqual({ count: 0, amount: 0, full: 0, partial: 0, gross: 6_000, averageHoursToRefund: null });
    expect(r.series.filter((p) => p.count > 0)).toEqual([
      { date: '2026-03-10', count: 1, amount: 15_000 },
      { date: '2026-03-11', count: 1, amount: 2_000 },
    ]);
    expect(r.timeToRefund.map((b) => b.count)).toEqual([0, 0, 2, 0, 0]); // 24 h and 30 h: "under 7 days"
    expect(r.byMethod).toEqual([{ key: 'card', count: 2, amount: 17_000, previous: { count: 0, amount: 0 } }]);
    expect(r.byBrand[0]).toMatchObject({ key: 'visa', count: 2, amount: 17_000 });
  });

  it('method / brand / amount filters follow the refunded payment', async () => {
    const a = await seed();
    const onlyBig = await refundsReport(t.db, a, q({ minAmount: 10_000 }), NOW);
    expect(onlyBig.totals.current).toMatchObject({ count: 1, amount: 15_000 });
    const wallet = await refundsReport(t.db, a, q({ method: 'apple_pay' }), NOW);
    expect(wallet.totals.current).toMatchObject({ count: 0, amount: 0 });
  });
});

describe('customers report', () => {
  it('unique, new vs returning, repeat, frequency and concentration, case-insensitively and without any e-mail in the output', async () => {
    const a = await seed();
    const r = await customersReport(t.db, a, q({ compare: 'previous' }), NOW);
    expect(() => KPI_REPORT_SCHEMAS.customers.parse(r)).not.toThrow();
    // a@ (3 payments, 'A@X.test ' counts as the same person), c@ and d@ (who already paid in January)
    expect(r.totals.current).toEqual({ unique: 3, new: 2, returning: 1, repeat: 1, payments: 5, withoutCustomer: 0, revenue: 57_000 });
    expect(r.totals.previous).toEqual({ unique: 1, new: 1, returning: 0, repeat: 0, payments: 1, withoutCustomer: 0, revenue: 6_000 });
    expect(r.frequency.map((f) => f.customers)).toEqual([2, 0, 1, 0, 0]);
    expect(r.concentration?.top10).toBe(1);
    expect(r.concentration?.topTenPercent).toBeCloseTo(38_000 / 57_000, 6);
    expect(r.series.filter((p) => p.new > 0).map((p) => [p.date, p.new])).toEqual([
      ['2026-03-02', 1],
      ['2026-03-04', 1],
    ]);
    expect(r.series.find((p) => p.date === '2026-03-10')).toMatchObject({ active: 1 });
    expect(JSON.stringify(r)).not.toMatch(/@|x\.test/);
  });

  it('withholds the concentration while there are too few payments behind it', async () => {
    const { session: s } = await signedUp(t);
    await pay(t, s.account.id, { at: '2026-03-05T10:00:00.000Z', email: 'only@x.test' });
    const r = await customersReport(t.db, s.account.id, q(), NOW);
    expect(r.totals.current.unique).toBe(1);
    expect(r.concentration).toBeNull();
  });

  it('counts approved payments that carry no customer apart', async () => {
    const { session: s } = await signedUp(t);
    await pay(t, s.account.id, { at: '2026-03-05T10:00:00.000Z', email: null });
    await pay(t, s.account.id, { at: '2026-03-05T11:00:00.000Z', email: '   ' });
    const r = await customersReport(t.db, s.account.id, q(), NOW);
    expect(r.totals.current).toMatchObject({ unique: 0, payments: 0, withoutCustomer: 2 });
  });
});

describe('payouts report', () => {
  async function seedPayouts() {
    const { session: s } = await signedUp(t);
    const a = s.account.id as string;
    const live = { mode: 'live' as const };
    const first = await payout(t, a, {
      ...live,
      at: '2026-03-05T10:00:00.000Z',
      amount: 100_000,
      status: 'paid',
      processed: '2026-03-05T22:00:00.000Z',
    });
    await payout(t, a, { ...live, at: '2026-03-06T10:00:00.000Z', amount: 50_000, status: 'pending', network: 'ethereum' });
    await payout(t, a, { ...live, at: '2026-03-07T10:00:00.000Z', amount: 30_000, status: 'in_transit' });
    await payout(t, a, { ...live, at: '2026-03-08T10:00:00.000Z', amount: 20_000, status: 'failed' });
    await payout(t, a, { ...live, at: '2026-03-09T10:00:00.000Z', amount: 10_000, status: 'canceled' });
    await payout(t, a, {
      ...live,
      at: '2026-03-10T10:00:00.000Z',
      amount: 5_000,
      status: 'paid',
      fee: 0,
      usdt: 5_000,
      network: null,
      processed: '2026-03-10T11:00:00.000Z',
    });
    // the ledger behind the balance: a 2 000.00 payment (fee 60.00) available two days later, the first withdrawal, and a later 400.00 payment (fee 12.00)
    await pay(t, a, { ...live, at: '2026-03-01T10:00:00.000Z', amount: 200_000, fee: 6_000 });
    await payoutDebit(t, a, first, 100_000, '2026-03-05T10:00:00.000Z');
    await pay(t, a, { ...live, at: '2026-03-08T10:00:00.000Z', amount: 40_000, fee: 1_200 });
    return a;
  }

  it('totals, status and network splits, series and the balance evolution (available vs still settling)', async () => {
    const a = await seedPayouts();
    const r = await payoutsReport(t.db, a, q({ mode: 'live' }), NOW);
    expect(() => KPI_REPORT_SCHEMAS.payouts.parse(r)).not.toThrow();
    // failed and canceled withdrawals are money that came back: not counted
    expect(r.totals.current).toEqual({
      count: 4,
      gross: 185_000,
      fee: 1_500,
      usdt: 183_500,
      paidCount: 2,
      paidUsdt: 104_500,
      pendingGross: 80_000,
      averageHoursToPaid: 6.5,
    });
    expect(r.byStatus.map((x) => [x.status, x.count, x.gross])).toEqual([
      ['pending', 1, 50_000],
      ['in_transit', 1, 30_000],
      ['paid', 2, 105_000],
      ['failed', 1, 20_000],
      ['canceled', 1, 10_000],
    ]);
    expect(r.byNetwork.map((x) => [x.network, x.count, x.gross, x.fee, x.usdt])).toEqual([
      ['tron', 2, 130_000, 1_000, 129_000],
      ['ethereum', 1, 50_000, 500, 49_500],
      ['other', 1, 5_000, 0, 5_000],
    ]);
    expect(r.series.filter((p) => p.count > 0).map((p) => [p.date, p.gross])).toEqual([
      ['2026-03-05', 100_000],
      ['2026-03-06', 50_000],
      ['2026-03-07', 30_000],
      ['2026-03-10', 5_000],
    ]);
    const at = (d: string) => r.balance.series.find((p) => p.date === d)!;
    expect(at('2026-03-02')).toMatchObject({ available: 0, pending: 194_000 }); // booked on the 1st, available on the 3rd
    expect(at('2026-03-03')).toMatchObject({ available: 194_000, pending: 0 });
    expect(at('2026-03-05')).toMatchObject({ available: 94_000, pending: 0 }); // the withdrawal
    expect(at('2026-03-08')).toMatchObject({ available: 94_000, pending: 38_800 }); // a new payment, still settling
    expect(at('2026-03-10')).toMatchObject({ available: 132_800, pending: 0 });
    expect(r.balance).toMatchObject({ available: 132_800, pending: 0 });
  });

  it('a TEST withdrawal follows the simulated clock, a LIVE one is exactly what staff stored; the two never mix', async () => {
    const a = await seedPayouts();
    await payout(t, a, { mode: 'test', at: '2026-03-12T10:00:00.000Z', amount: 40_000, status: 'pending' }); // long past: the simulation has paid it
    const test = await payoutsReport(t.db, a, q({ mode: 'test' }), NOW);
    expect(test.totals.current).toMatchObject({ count: 1, gross: 40_000, paidCount: 1 });
    const live = await payoutsReport(t.db, a, q({ mode: 'live' }), NOW);
    expect(live.totals.current.count).toBe(4);
  });
});

describe('fees report', () => {
  it('splits the fees into the percentage and the fixed part from the stored rate, and keeps the untracked rest apart', async () => {
    const a = await seed();
    await payout(t, a, { mode: 'test', at: '2026-03-12T10:00:00.000Z', amount: 20_000, status: 'paid', fee: 500 });
    const r = await feesReport(t.db, a, q({ compare: 'previous' }), NOW);
    expect(() => KPI_REPORT_SCHEMAS.fees.parse(r)).not.toThrow();
    expect(r.totals.current).toEqual({ fees: 1_710, gross: 57_000, approved: 5, percentagePart: 840, fixedPart: 60, untracked: 810 });
    expect(r.totals.current.percentagePart + r.totals.current.fixedPart + r.totals.current.untracked).toBe(r.totals.current.fees);
    expect(r.byMethod.map((m) => [m.key, m.fees, m.gross, m.approved])).toEqual([
      ['card', 1_590, 53_000, 4],
      ['apple_pay', 120, 4_000, 1],
    ]);
    expect(r.withdrawals).toEqual({ count: 1, fee: 500, previousFee: 0 });
  });
});

describe('filters', () => {
  it('each filter alone and combined, including the edges of the amount range', async () => {
    const a = await seed();
    const gross = async (over: Record<string, unknown>) => (await salesReport(t.db, a, q(over), NOW)).totals.current;
    expect((await gross({ method: 'apple_pay' })).gross).toBe(4_000);
    expect((await gross({ brand: 'mastercard' })).gross).toBe(20_000);
    expect((await gross({ brand: 'other' })).gross).toBe(4_000); // no card network
    expect(await gross({ status: 'rejected' })).toEqual({ gross: 0, fees: 0, approved: 0, rejected: 1 });
    expect((await gross({ status: 'refunded' })).gross).toBe(15_000);
    expect((await gross({ minAmount: 10_000, maxAmount: 15_000 })).gross).toBe(25_000); // both edges are included
    expect((await gross({ minAmount: 10_001, maxAmount: 14_999 })).gross).toBe(0);
    expect((await gross({ method: 'card', brand: 'visa', minAmount: 9_000 })).gross).toBe(25_000); // visa cards of at least 90.00: 10_000 + 15_000
    const r = await salesReport(t.db, a, q({ method: 'card', status: 'approved', minAmount: 1 }), NOW);
    expect(r.meta.applied).toEqual(['method', 'status', 'amount']);
    expect(r.meta.ignored).toEqual([]);
  });

  it('says which asked-for filters a topic cannot honour', async () => {
    const a = await seed();
    const r = await payoutsReport(t.db, a, q({ method: 'card', minAmount: 5 }), NOW);
    expect(r.meta.applied).toEqual([]);
    expect(r.meta.ignored).toEqual(['method', 'amount']);
  });
});

describe('time zones, daylight saving and buckets', () => {
  it("buckets by the viewer's calendar day across a 23-hour day (Europe/Berlin, 29 March 2026)", async () => {
    const { session: s } = await signedUp(t);
    const a = s.account.id as string;
    await pay(t, a, { at: '2026-03-28T22:30:00.000Z' }); // 23:30 CET on the 28th
    await pay(t, a, { at: '2026-03-28T23:30:00.000Z' }); // 00:30 CET on the 29th
    await pay(t, a, { at: '2026-03-29T21:30:00.000Z' }); // 23:30 CEST on the 29th (clocks went forward at 02:00)
    await pay(t, a, { at: '2026-03-29T22:30:00.000Z' }); // 00:30 CEST on the 30th
    const r = await salesReport(t.db, a, q({ from: '2026-03-28', to: '2026-03-30', tz: 'Europe/Berlin' }), NOW);
    expect(r.meta.timeZone).toBe('Europe/Berlin');
    expect(r.series.map((p) => [p.date, p.approved])).toEqual([
      ['2026-03-28', 1],
      ['2026-03-29', 2],
      ['2026-03-30', 1],
    ]);
    const one = await salesReport(t.db, a, q({ from: '2026-03-29', to: '2026-03-29', tz: 'Europe/Berlin' }), NOW);
    expect(one.totals.current.approved).toBe(2); // the 23-hour day holds exactly the payments that happened in it
    expect(one.hours.find((h) => h.hour === 23)?.approved).toBe(1);
    expect(one.hours.find((h) => h.hour === 0)?.approved).toBe(1);
  });

  it('falls back to UTC for an unknown zone and never lets the zone name reach SQL as text', async () => {
    const { session: s } = await signedUp(t);
    const r = await salesReport(t.db, s.account.id, q({ tz: 'Mars/Olympus_Mons' }), NOW);
    expect(r.meta.timeZone).toBe('UTC');
    expect(() => KpiReportQuerySchema.parse({ from: '2026-03-02', to: '2026-03-03', tz: "UTC'; DROP TABLE payments;--" })).toThrow();
  });

  it("week buckets start on Monday and month buckets on the 1st, in the viewer's zone", async () => {
    const { session: s } = await signedUp(t);
    const a = s.account.id as string;
    await pay(t, a, { at: '2026-02-04T12:00:00.000Z', amount: 1_000 }); // a Wednesday
    await pay(t, a, { at: '2026-01-31T23:30:00.000Z', amount: 2_000 }); // already 1 February in Berlin
    const week = await salesReport(t.db, a, q({ from: '2026-01-26', to: '2026-02-08', tz: 'Europe/Berlin', granularity: 'week' }), NOW);
    expect(week.meta.bucket).toBe('week');
    // 31 Jan 23:30 UTC is already Sunday 1 February in Berlin: the last day of the week that starts on Monday 26 January
    expect(week.series.map((p) => [p.date, p.gross])).toEqual([
      ['2026-01-26', 2_000],
      ['2026-02-02', 1_000],
    ]);
    const month = await salesReport(t.db, a, q({ from: '2026-01-15', to: '2026-02-28', tz: 'Europe/Berlin', granularity: 'month' }), NOW);
    expect(month.series.map((p) => [p.date, p.gross])).toEqual([
      ['2026-01-01', 0],
      ['2026-02-01', 3_000],
    ]);
  });

  it('auto granularity: day up to 62 days, week up to 270, month beyond; a single day and the longest window both work', async () => {
    const { session: s } = await signedUp(t);
    const a = s.account.id as string;
    const auto = async (from: string, to: string) => (await salesReport(t.db, a, q({ from, to }), NOW)).meta.bucket;
    expect(await auto('2026-03-01', '2026-03-01')).toBe('day');
    expect(await auto('2026-01-01', '2026-03-03')).toBe('day'); // 62 days
    expect(await auto('2026-01-01', '2026-03-04')).toBe('week'); // 63 days
    expect(await auto('2025-02-09', '2026-03-15')).toBe('month'); // 400 days
    const longest = await salesReport(t.db, a, q({ from: '2025-02-09', to: '2026-03-15', granularity: 'day' }), NOW);
    expect(longest.meta.period.days).toBe(400);
    expect(longest.series).toHaveLength(400);
  });
});

describe('compare builder', () => {
  const cq = (over: Record<string, unknown> = {}) =>
    KpiCompareQuerySchema.parse({ from: '2026-03-02', to: '2026-03-15', compare: 'previous', tz: 'UTC', ...over });

  it('the total of every metric, period against comparison', async () => {
    const a = await seed();
    const total = async (metric: string) => (await compareReport(t.db, a, cq({ metric, dimension: 'total' }), NOW)).totals;
    expect(await total('gross')).toEqual({ a: 57_000, b: 6_000 });
    expect(await total('net')).toEqual({ a: 55_290, b: 5_820 });
    expect(await total('fees')).toEqual({ a: 1_710, b: 180 });
    expect(await total('approved')).toEqual({ a: 5, b: 1 });
    expect(await total('rejected')).toEqual({ a: 1, b: 1 });
    expect((await total('approval_rate')).a).toBeCloseTo(5 / 6, 9);
    expect(await total('average_ticket')).toEqual({ a: 11_400, b: 6_000 });
    expect(await total('refund_amount')).toEqual({ a: 17_000, b: 0 });
    expect(await total('refund_count')).toEqual({ a: 2, b: 0 });
    expect((await total('refund_rate')).a).toBeCloseTo(17_000 / 57_000, 9);
    expect((await total('refund_rate')).b).toBe(0);
  });

  it('by method, by time (aligned bucket by bucket), by weekday and by hour', async () => {
    const a = await seed();
    const method = await compareReport(t.db, a, cq({ metric: 'gross', dimension: 'method' }), NOW);
    expect(method.rows).toEqual([
      { key: 'card', a: 53_000, b: 6_000, keyB: 'card' },
      { key: 'apple_pay', a: 4_000, b: 0, keyB: 'apple_pay' },
    ]);
    const time = await compareReport(t.db, a, cq({ metric: 'gross', dimension: 'time' }), NOW);
    expect(time.rows).toHaveLength(14);
    expect(time.rows[0]).toEqual({ key: '2026-03-02', a: 10_000, b: 0, keyB: '2026-02-16' });
    expect(time.rows[4]).toEqual({ key: '2026-03-06', a: 0, b: 6_000, keyB: '2026-02-20' }); // the 5th day of each window
    const weekday = await compareReport(t.db, a, cq({ metric: 'gross', dimension: 'weekday' }), NOW);
    expect(weekday.rows.map((r) => r.a)).toEqual([25_000, 28_000, 4_000, 0, 0, 0, 0]); // Monday first
    const hour = await compareReport(t.db, a, cq({ metric: 'gross', dimension: 'hour' }), NOW);
    expect(hour.rows).toHaveLength(24);
    expect(hour.rows[10]!.a).toBe(10_000);
    const refunds = await compareReport(t.db, a, cq({ metric: 'refund_amount', dimension: 'time' }), NOW);
    expect(refunds.rows.filter((r) => (r.a ?? 0) > 0).map((r) => [r.key, r.a])).toEqual([
      ['2026-03-10', 15_000],
      ['2026-03-11', 2_000],
    ]);
  });

  it('year-over-year and a custom period both pick the right second window; "none" has no second column', async () => {
    const a = await seed();
    await pay(t, a, { at: '2025-03-04T10:00:00.000Z', amount: 9_000, fee: 270 });
    const yoy = await compareReport(t.db, a, cq({ compare: 'year', metric: 'gross', dimension: 'total' }), NOW);
    expect(yoy.meta.comparison?.period).toEqual({ from: '2025-03-02', to: '2025-03-15', days: 14 });
    expect(yoy.totals).toEqual({ a: 57_000, b: 9_000 });
    const custom = await compareReport(
      t.db,
      a,
      cq({ compare: 'custom', compareFrom: '2026-02-20', compareTo: '2026-02-20', metric: 'gross', dimension: 'total' }),
      NOW,
    );
    expect(custom.totals).toEqual({ a: 57_000, b: 6_000 });
    const none = await compareReport(t.db, a, cq({ compare: 'none', metric: 'gross', dimension: 'total' }), NOW);
    expect(none.totals).toEqual({ a: 57_000, b: null });
    expect(none.rows[0]!.b).toBeNull();
  });

  it('a rate is null (not 0) when there is nothing to divide by', async () => {
    const { session: s } = await signedUp(t);
    const r = await compareReport(t.db, s.account.id, cq({ metric: 'approval_rate', dimension: 'total' }), NOW);
    expect(r.totals).toEqual({ a: null, b: null });
  });
});

describe('isolation', () => {
  it("another account's payments, refunds, customers and withdrawals never appear, and the other mode and currency stay out", async () => {
    const mine = await seed();
    const { session: other } = await signedUp(t);
    const o = other.account.id as string;
    const p = await pay(t, o, { at: '2026-03-05T10:00:00.000Z', amount: 777_000, email: 'leak@x.test' });
    await refund(t, o, p, 777_000, '2026-03-06T10:00:00.000Z');
    await payout(t, o, { mode: 'test', at: '2026-03-07T10:00:00.000Z', amount: 500_000, status: 'paid' });
    const sales = await salesReport(t.db, mine, q(), NOW);
    expect(sales.totals.current.gross).toBe(57_000);
    expect(JSON.stringify(await refundsReport(t.db, mine, q(), NOW))).not.toContain('777000');
    expect((await customersReport(t.db, mine, q(), NOW)).totals.current.unique).toBe(3);
    expect((await payoutsReport(t.db, mine, q(), NOW)).totals.current.count).toBe(0);
    const eur = await salesReport(t.db, mine, q({ currency: 'EUR' }), NOW);
    expect(eur.totals.current.gross).toBe(7_000);
  });
});

describe('query validation (the contract)', () => {
  const bad = (over: Record<string, unknown>) => KpiReportQuerySchema.safeParse({ from: '2026-03-02', to: '2026-03-15', ...over }).success;
  it('accepts the documented shapes and refuses everything else', () => {
    expect(bad({})).toBe(true);
    expect(
      bad({
        granularity: 'month',
        compare: 'year',
        method: 'card',
        brand: 'visa',
        status: 'approved',
        minAmount: '100',
        maxAmount: 500,
        format: 'csv',
        currency: 'EUR',
        mode: 'live',
      }),
    ).toBe(true);
    expect(bad({ from: '2026-03-16' })).toBe(false); // inverted
    expect(bad({ from: '2025-01-01', to: '2026-03-15' })).toBe(false); // more than 400 days
    expect(bad({ from: '2026-02-30' })).toBe(false); // not a real date
    expect(bad({ from: '1999-12-31' })).toBe(false);
    expect(bad({ from: '26-03-02' })).toBe(false);
    expect(bad({ accountId: 'acct_other' })).toBe(false); // the account is never a parameter
    expect(bad({ compare: 'custom' })).toBe(false); // needs both dates
    expect(bad({ compare: 'custom', compareFrom: '2026-02-01', compareTo: '2026-01-01' })).toBe(false);
    expect(bad({ compare: 'previous', compareFrom: '2026-02-01', compareTo: '2026-02-02' })).toBe(false); // dates only with custom
    expect(bad({ compare: 'sometimes' })).toBe(false);
    expect(bad({ minAmount: 500, maxAmount: 100 })).toBe(false);
    expect(bad({ minAmount: -1 })).toBe(false);
    expect(bad({ minAmount: 'abc' })).toBe(false);
    expect(bad({ minAmount: 1.5 })).toBe(false);
    expect(bad({ minAmount: 10 ** 13 })).toBe(false);
    expect(bad({ method: 'cheque' })).toBe(false);
    expect(bad({ brand: 'amex' })).toBe(false);
    expect(bad({ status: 'pending' })).toBe(false);
    expect(bad({ format: 'xml' })).toBe(false);
    expect(bad({ granularity: 'hour' })).toBe(false);
    expect(bad({ currency: 'GBP' })).toBe(false);
    expect(bad({ mode: 'prod' })).toBe(false);
    expect(bad({ tz: 'a'.repeat(65) })).toBe(false);
  });
  it('the compare builder only takes metrics and dimensions from its allow-list', () => {
    const ok = (o: Record<string, unknown>) => KpiCompareQuerySchema.safeParse({ from: '2026-03-02', to: '2026-03-15', ...o }).success;
    expect(ok({ metric: 'gross', dimension: 'hour' })).toBe(true);
    expect(ok({ metric: 'gross; DROP TABLE payments' })).toBe(false);
    expect(ok({ metric: 'customers' })).toBe(false);
    expect(ok({ dimension: 'customer_email' })).toBe(false);
  });
});
