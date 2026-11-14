import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KpiReportSchema, kpiRatios, type Currency, type KpiReport, type Mode } from '@cashew/shared';
import { buildKpiReport } from '../src/modules/kpi/service.js';
import { balancesFor } from '../src/modules/payments/ledger.js';
import { Client, approvedUser, makeApp, signedUp, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

/** Fixed "now": Sunday 15 March 2026, noon UTC. Nothing in the service tests reads the real clock. */
const NOW = new Date('2026-03-15T12:00:00.000Z');
const DAY = 86_400_000;
const at = (daysAgo: number, hour = 12, minute = 0) => {
  const d = new Date(NOW.getTime() - daysAgo * DAY);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
};

interface P {
  at: string;
  amount?: number;
  status?: 'succeeded' | 'failed' | 'refunded';
  mode?: Mode;
  currency?: Currency;
  brand?: 'visa' | 'mastercard' | null;
  code?: string | null;
  email?: string | null;
  fee?: number;
}
let seq = 0;
/** Inserts a payment (+ its ledger entries when it was approved) exactly the way recordPayment does, at any time in the past. */
async function pay(accountId: string, p: P, db = t.db): Promise<string> {
  const id = `pay_kpi${String(++seq).padStart(8, '0')}`;
  const status = p.status ?? 'succeeded';
  const amount = p.amount ?? 10_000;
  const ok = status !== 'failed';
  const fee = ok ? (p.fee ?? Math.round(amount * 0.03)) : 0;
  const mode = p.mode ?? 'test';
  const currency = p.currency ?? 'USD';
  await db.run(
    'INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, card_brand, customer_email, failure_code, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id,
    accountId,
    mode,
    amount,
    currency,
    fee,
    ok && status !== 'refunded' ? amount - fee : 0,
    status,
    p.brand === null ? 'apple_pay' : 'card',
    p.brand === undefined ? 'visa' : p.brand,
    p.email === undefined ? null : p.email,
    ok ? null : (p.code ?? 'card_declined'),
    p.at,
  );
  if (ok) {
    const avail = new Date(Date.parse(p.at) + 2 * DAY).toISOString();
    for (const [amt, type] of [
      [amount, 'payment'],
      [-fee, 'fee'],
    ] as const)
      await db.run(
        'INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,?,?,?,?)',
        accountId,
        mode,
        currency,
        amt,
        type,
        id,
        avail,
        p.at,
      );
  }
  return id;
}
async function refund(accountId: string, paymentId: string, amount: number, when: string, mode: Mode = 'test', currency: Currency = 'USD') {
  await t.db.run(
    "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,'refund',?,?,?)",
    accountId,
    mode,
    currency,
    -amount,
    paymentId,
    when,
    when,
  );
}
async function payout(
  accountId: string,
  o: { at: string; amount: number; status: string; arrival?: string; mode?: Mode; currency?: Currency },
) {
  await t.db.run(
    "INSERT INTO payouts (id, account_id, mode, currency, amount, status, destination_label, arrival_date, created_at) VALUES (?,?,?,?,?,?, 'Test bank •••• 6789', ?, ?)",
    `po_kpi${String(++seq).padStart(8, '0')}`,
    accountId,
    o.mode ?? 'test',
    o.currency ?? 'USD',
    o.amount,
    o.status,
    o.arrival ?? new Date(Date.parse(o.at) + 90_000).toISOString(),
    o.at,
  );
}
const report = (
  accountId: string,
  q: Partial<{ mode: Mode; days: 7 | 30 | 90 | 365; currency: Currency; tz: string }> = {},
  now = NOW,
): Promise<KpiReport> => buildKpiReport(t.app.ctx, accountId, { mode: 'test', days: 30, currency: 'USD', tz: 'UTC', ...q }, now);

describe('KPI report (service)', () => {
  it('an account with no data gets a complete, all-zero report with a stable shape', async () => {
    const { session } = await signedUp(t);
    for (const days of [7, 30, 90, 365] as const) {
      const r = await report(session.account.id, { days });
      expect(() => KpiReportSchema.parse(r)).not.toThrow();
      expect(r.series).toHaveLength(days === 365 ? 53 : days);
      expect(r.granularity).toBe(days === 365 ? 'week' : 'day');
      expect(r.weekdays).toHaveLength(7);
      expect(r.hours).toHaveLength(24);
      expect(r.heatmap.flat()).toHaveLength(168);
      expect(r.totals.current).toEqual({
        gross: 0,
        fees: 0,
        approved: 0,
        rejected: 0,
        refundCount: 0,
        refundAmount: 0,
        payoutCount: 0,
        payoutAmount: 0,
      });
      expect(r.totals.previous).toEqual(r.totals.current);
      expect(r.topDays).toEqual([]);
      expect(r.insights).toEqual([]);
      expect(r.customers).toEqual({ unique: 0, repeat: 0, payments: 0 });
      expect(r.payouts.byStatus.map((s) => s.status)).toEqual(['pending', 'in_transit', 'paid', 'failed', 'canceled']);
      expect(r.payouts).toMatchObject({ available: 0, notSettled: 0, averageHoursToPaid: null, averageDaysBetween: null, upcoming: [] });
    }
    expect((await report(session.account.id)).period).toEqual({ from: '2026-02-14', to: '2026-03-15' });
    expect((await report(session.account.id)).previousPeriod).toEqual({ from: '2026-01-15', to: '2026-02-13' });
  });

  it('counts approved (succeeded + refunded), rejected, gross, fees and the derived rates; windows are exact', async () => {
    const { session } = await signedUp(t);
    const a = session.account.id;
    await pay(a, { at: at(1), amount: 10_000, fee: 320 });
    await pay(a, { at: at(2), amount: 20_000, fee: 610, status: 'refunded' }); // was approved
    await pay(a, { at: at(3), amount: 5_000, status: 'failed' });
    await pay(a, { at: at(4), amount: 7_000, status: 'failed', code: 'insufficient_funds' });
    await pay(a, { at: at(29, 0, 0), amount: 1_000, fee: 59 }); // first instant of the 30-day window (14 Feb 00:00)
    await pay(a, { at: at(30, 23, 59), amount: 4_000, fee: 100 }); // 13 Feb: previous period
    await pay(a, { at: at(40), amount: 6_000, fee: 100 }); // previous period
    await pay(a, { at: at(61), amount: 99_000 }); // before both
    const r = await report(a);
    expect(r.totals.current).toMatchObject({ gross: 31_000, fees: 989, approved: 3, rejected: 2 });
    expect(r.totals.previous).toMatchObject({ gross: 10_000, fees: 200, approved: 2, rejected: 0 });
    const k = kpiRatios(r.totals.current);
    expect(k.net).toBe(30_011);
    expect(k.approvalRate).toBeCloseTo(3 / 5, 10);
    expect(k.averageTicket).toBe(10_333);
    expect(r.series.reduce((s, x) => s + x.gross, 0)).toBe(31_000);
    expect(r.series[0]).toMatchObject({ date: '2026-02-14', gross: 1_000, approved: 1 });
    expect(r.series.at(-1)).toMatchObject({ date: '2026-03-15', gross: 0 });
    // Heatmap / weekday / hour cells add up to the summary, exactly.
    expect(r.heatmap.flat().reduce((x, y) => x + y, 0)).toBe(r.totals.current.approved);
    expect(r.weekdays.reduce((x, d) => x + d.approved, 0)).toBe(3);
    expect(r.hours.reduce((x, d) => x + d.gross, 0)).toBe(31_000);
    expect(r.topDays[0]).toMatchObject({ gross: 20_000, approved: 1 });
  });

  it('time zones move payments between days, weekdays and hours (and DST is respected)', async () => {
    const { session } = await signedUp(t);
    const a = session.account.id;
    await pay(a, { at: '2026-03-14T23:30:00.000Z' }); // Saturday 23:30 UTC
    await pay(a, { at: '2026-03-14T22:30:00.000Z', amount: 5_000 });
    const utc = await report(a, { tz: 'UTC', days: 7 });
    const berlin = await report(a, { tz: 'Europe/Berlin', days: 7 });
    const kiri = await report(a, { tz: 'Pacific/Kiritimati', days: 7 });
    expect(utc.heatmap[5]![23]).toBe(1);
    expect(utc.heatmap[5]![22]).toBe(1);
    expect(berlin.heatmap[6]![0]).toBe(1); // Sunday 00:30 (UTC+1)
    expect(berlin.heatmap[5]![23]).toBe(1);
    expect(kiri.heatmap[6]![13]).toBe(1); // Sunday 13:30 (UTC+14)
    expect(berlin.timeZone).toBe('Europe/Berlin');
    // The window moves with the zone: for the viewer in Kiritimati it is already Monday 16 March.
    expect(kiri.period.to).toBe('2026-03-16');
    // Nothing is lost or invented in any zone.
    for (const r of [utc, berlin, kiri]) expect(r.totals.current).toMatchObject({ approved: 2, gross: 15_000 });
    // Across the Berlin spring-forward night: 00:30Z and 22:30Z on 29 March fall on 29 March and 30 March respectively.
    await pay(a, { at: '2026-03-29T00:30:00.000Z', amount: 100 });
    await pay(a, { at: '2026-03-29T22:30:00.000Z', amount: 200 });
    const dst = await report(a, { tz: 'Europe/Berlin', days: 7 }, new Date('2026-03-31T10:00:00Z'));
    expect(dst.series.find((s) => s.date === '2026-03-29')).toMatchObject({ gross: 100 });
    expect(dst.series.find((s) => s.date === '2026-03-30')).toMatchObject({ gross: 200 });
    expect(dst.heatmap[6]![1]).toBe(1); // 01:30 CET on Sunday the 29th
    expect(dst.heatmap[0]![0]).toBe(1); // 00:30 CEST on Monday the 30th
  });

  it('an unknown time zone is served as UTC', async () => {
    const { session } = await signedUp(t);
    await pay(session.account.id, { at: at(1, 23, 30) });
    const r = await report(session.account.id, { tz: 'Mars/Olympus_Mons' });
    expect(r.timeZone).toBe('UTC');
    expect(r.heatmap[5]![23]).toBe(1); // Saturday 23:30
  });

  it('refunds: events by refund date (partial ones count each), largest, time to refund, previous period', async () => {
    const { session } = await signedUp(t);
    const a = session.account.id;
    const p1 = await pay(a, { at: at(10, 10), amount: 10_000, status: 'refunded' });
    const p2 = await pay(a, { at: at(5, 10), amount: 8_000 });
    const p3 = await pay(a, { at: at(50, 10), amount: 8_000, status: 'refunded' });
    await refund(a, p1, 10_000, at(9, 10)); // 24 h later
    await refund(a, p2, 1_000, at(5, 12)); // 2 h later (partial)
    await refund(a, p2, 500, at(4, 10)); // 24 h later (partial)
    await refund(a, p3, 8_000, at(40, 10)); // previous period
    const r = await report(a);
    expect(r.totals.current).toMatchObject({ refundCount: 3, refundAmount: 11_500, gross: 18_000 });
    expect(r.totals.previous).toMatchObject({ refundCount: 1, refundAmount: 8_000 });
    expect(kpiRatios(r.totals.current).refundRate).toBeCloseTo(11_500 / 18_000, 10);
    expect(r.refunds.largest.map((x) => [x.id, x.amount])).toEqual([
      [p1, 10_000],
      [p2, 1_000],
      [p2, 500],
    ]);
    expect(r.refunds.averageHoursToRefund).toBeCloseTo((24 + 2 + 24) / 3, 6);
    expect(r.series.reduce((s, x) => s + x.refundAmount, 0)).toBe(11_500);
    expect(r.series.reduce((s, x) => s + x.refundCount, 0)).toBe(3);
    expect(r.refunds.largest.every((x) => !('email' in x))).toBe(true);
  });

  it('payouts: effective status, paid totals, timing, gaps, ledger balances and upcoming settlements', async () => {
    const { session } = await signedUp(t);
    const a = session.account.id;
    await pay(a, { at: at(20), amount: 100_000, fee: 0 }); // available (20 days old)
    await pay(a, { at: at(0, 11), amount: 50_000, fee: 0 }); // settles 17 March 11:00 UTC (T+2)
    await payout(a, { at: at(12, 10), amount: 20_000, status: 'paid', arrival: at(10, 10) }); // 48 h to arrive
    await payout(a, { at: at(6, 10), amount: 10_000, status: 'paid', arrival: at(5, 10) }); // 24 h
    await payout(a, { at: at(2, 10), amount: 5_000, status: 'failed' });
    await payout(a, { at: at(0, 11, 30), amount: 3_000, status: 'pending' }); // test payout from 30 min ago, long past 90 s: resolves to paid
    await payout(a, { at: at(45, 10), amount: 7_000, status: 'paid' }); // previous period
    const r = await report(a);
    const by = Object.fromEntries(r.payouts.byStatus.map((s) => [s.status, s]));
    expect(by.paid).toEqual({ status: 'paid', count: 3, amount: 33_000 });
    expect(by.failed).toEqual({ status: 'failed', count: 1, amount: 5_000 });
    expect(by.pending!.count + by.in_transit!.count).toBe(0);
    expect(r.totals.current).toMatchObject({ payoutCount: 3, payoutAmount: 33_000 });
    expect(r.totals.previous).toMatchObject({ payoutCount: 1, payoutAmount: 7_000 });
    expect(r.payouts.averageHoursToPaid).toBeCloseTo((48 + 24 + 90 / 3600) / 3, 3);
    // gaps between the 3 non-failed payouts: 6 days and ~6 days minus ~23h
    expect(r.payouts.averageDaysBetween).toBeGreaterThan(4);
    expect(r.series.reduce((s, x) => s + x.payoutAmount, 0)).toBe(38_000 - 5_000); // failed payouts are not counted as requested money
    // Balances are exactly the ledger helper's numbers; the settlement list shows the not-yet-available money by local day.
    const b = (await balancesFor(t.db, a, 'test', NOW)).find((x) => x.currency === 'USD')!;
    expect([r.payouts.available, r.payouts.notSettled]).toEqual([b.available, b.pending]);
    expect(r.payouts.notSettled).toBe(50_000);
    expect(r.payouts.upcoming).toEqual([{ date: '2026-03-17', amount: 50_000 }]);
  });

  it('customers: distinct e-mails (case-insensitive, trimmed), repeat buyers; failed attempts and missing e-mails are ignored; nothing identifying is returned', async () => {
    const { session } = await signedUp(t);
    const a = session.account.id;
    await pay(a, { at: at(1), email: 'Ada@Example.com' });
    await pay(a, { at: at(2), email: 'ada@example.com ' });
    await pay(a, { at: at(3), email: 'bob@example.com' });
    await pay(a, { at: at(4), email: 'cy@example.com', status: 'failed' });
    await pay(a, { at: at(5), email: null });
    await pay(a, { at: at(6), email: 'dee@example.com', status: 'refunded' });
    const r = await report(a);
    expect(r.customers).toEqual({ unique: 3, repeat: 1, payments: 4 });
    const json = JSON.stringify(r);
    expect(json).not.toMatch(/example\.com|@/);
  });

  it('declines: raw failure codes become neutral reasons, brands split approved vs rejected', async () => {
    const { session } = await signedUp(t);
    const a = session.account.id;
    await pay(a, { at: at(1), status: 'failed', code: 'card_declined', brand: 'visa', amount: 1_000 });
    await pay(a, { at: at(1), status: 'failed', code: 'generic_decline', brand: 'visa', amount: 2_000 });
    await pay(a, { at: at(1), status: 'failed', code: 'insufficient_funds', brand: 'mastercard', amount: 3_000 });
    await pay(a, { at: at(1), status: 'failed', code: 'pi_3Abc_secret_xyz', brand: 'mastercard', amount: 4_000 });
    await pay(a, { at: at(2), brand: 'visa', amount: 9_000 });
    await pay(a, { at: at(2), brand: 'mastercard', amount: 8_000 });
    await pay(a, { at: at(2), brand: null, amount: 7_000 });
    const r = await report(a);
    expect(r.declines.reasons).toEqual([
      { reason: 'declined', count: 2, amount: 3_000 },
      { reason: 'insufficient_funds', count: 1, amount: 3_000 },
      { reason: 'other', count: 1, amount: 4_000 },
    ]);
    expect(r.declines.brands).toEqual([
      { brand: 'visa', approved: 1, rejected: 2, approvedAmount: 9_000, rejectedAmount: 3_000 },
      { brand: 'mastercard', approved: 1, rejected: 2, approvedAmount: 8_000, rejectedAmount: 7_000 },
      { brand: 'other', approved: 1, rejected: 0, approvedAmount: 7_000, rejectedAmount: 0 },
    ]);
    expect(JSON.stringify(r)).not.toMatch(/card_declined|generic_decline|pi_3|secret/);
  });

  it('is scoped to the account, the mode and the currency (nothing leaks across them)', async () => {
    const A = (await signedUp(t)).session.account.id;
    const B = (await signedUp(t)).session.account.id;
    await pay(A, { at: at(1), amount: 1_111 });
    await pay(B, { at: at(1), amount: 9_999, email: 'b@example.com' });
    await pay(A, { at: at(1), amount: 5_555, mode: 'live' });
    await pay(A, { at: at(1), amount: 7_777, currency: 'EUR' });
    await refund(B, await pay(B, { at: at(3) }), 100, at(1));
    await payout(B, { at: at(2), amount: 1_000, status: 'paid' });
    const test = await report(A);
    expect(test.totals.current).toMatchObject({ gross: 1_111, approved: 1, refundCount: 0, payoutCount: 0 });
    expect((await report(A, { mode: 'live' })).totals.current).toMatchObject({ gross: 5_555, approved: 1 });
    expect((await report(A, { currency: 'EUR' })).totals.current).toMatchObject({ gross: 7_777, approved: 1 });
    expect((await report(B)).totals.current.gross).toBe(9_999 + 10_000);
    expect((await report(A)).customers.unique).toBe(0);
    expect((await report(A)).payouts.notSettled).toBe(1_111 - Math.round(1_111 * 0.03)); // settles in two days
  });

  it('checkout sessions that nobody paid are not payments and never appear in the KPIs', async () => {
    const { session } = await signedUp(t);
    const a = session.account.id;
    await t.db.run(
      "INSERT INTO checkout_sessions (id, account_id, mode, amount, currency, provider, status, expires_at, created_at) VALUES ('pay_open_1', ?, 'test', 5000, 'USD', 'sandbox', 'open', ?, ?)",
      a,
      at(-1),
      at(1),
    );
    expect((await report(a)).totals.current).toMatchObject({ approved: 0, rejected: 0, gross: 0 });
  });
});

describe('GET /api/kpi', () => {
  const get = (c: Client, qs = '') => c.get(`/api/kpi${qs}`);

  it('requires a signed-in user', async () => {
    expect((await get(new Client(t.app))).status).toBe(401);
  });

  it('answers with a valid report, no-store caching and the viewer zone', async () => {
    const { c } = await signedUp(t);
    const r = await get(c, '?days=7&currency=EUR&tz=America/Sao_Paulo');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(KpiReportSchema.parse(r.body)).toMatchObject({ mode: 'test', currency: 'EUR', days: 7, timeZone: 'America/Sao_Paulo' });
    expect((await get(c)).body).toMatchObject({ days: 30, currency: 'USD', timeZone: 'UTC' });
    expect((await get(c, '?tz=Mars/Base_One')).body.timeZone).toBe('UTC'); // well-formed but unknown zone: served as UTC
  });

  it('validates the query strictly', async () => {
    const { c } = await signedUp(t);
    for (const qs of [
      '?accountId=acct_other',
      '?days=45',
      '?days=-7',
      '?currency=GBP',
      `?tz=${'a'.repeat(65)}`,
      '?tz=Europe%2FBerlin%3B%20DROP%20TABLE',
      '?mode=demo',
      '?foo=bar',
    ]) {
      const r = await get(c, qs);
      expect(r.status, qs).toBe(400);
      expect(r.body.error.code).toBe('validation_error');
    }
  });

  it("never shows another account's data, even when the client tries to name the account", async () => {
    const A = await signedUp(t);
    const B = await signedUp(t);
    await pay(B.session.account.id, { at: new Date(Date.now() - DAY).toISOString(), amount: 424_242, email: 'victim@example.com' });
    const own = await get(A.c);
    expect(own.body.totals.current.gross).toBe(0);
    expect(JSON.stringify(own.body)).not.toContain('424242');
    expect((await get(A.c, `?accountId=${B.session.account.id}`)).status).toBe(400);
    const theirs = await get(B.c);
    expect(theirs.body.totals.current.gross).toBe(424_242);
    expect(JSON.stringify(theirs.body)).not.toMatch(/victim|example\.com/);
  });

  it('test mode user cannot read live data; an approved user reads live separately from test', async () => {
    const test = await signedUp(t);
    await pay(test.session.account.id, { at: new Date(Date.now() - DAY).toISOString(), mode: 'live', amount: 3_000 });
    const denied = await get(test.c, '?mode=live');
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('live_mode_unavailable');

    const u = await approvedUser(t);
    const id = u.session.account.id;
    await pay(id, { at: new Date(Date.now() - DAY).toISOString(), mode: 'live', amount: 3_000 });
    await pay(id, { at: new Date(Date.now() - DAY).toISOString(), mode: 'test', amount: 500 });
    expect((await get(u.c, '?mode=live')).body.totals.current.gross).toBe(3_000);
    expect((await get(u.c, '?mode=test')).body.totals.current.gross).toBe(500);
  });

  it('builds a 12-month report from 5,000 payments quickly, with a consistent shape', async () => {
    const { c, session } = await signedUp(t);
    const id = session.account.id;
    // 5,000 payments in two statements (set-based: one round trip each), with the same distribution as before. Approved ones get their two ledger entries.
    await t.admin.run(
      `INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, card_brand, customer_email, failure_code, created_at)
       SELECT 'pay_kpiperf' || i, ?::text, 'test', 1000 + (i % 97) * 10, 'USD',
              CASE WHEN i % 11 = 0 THEN 0 ELSE round((1000 + (i % 97) * 10) * 0.03) END,
              CASE WHEN i % 11 = 0 OR i % 13 = 0 THEN 0 ELSE (1000 + (i % 97) * 10) - round((1000 + (i % 97) * 10) * 0.03) END,
              CASE WHEN i % 11 = 0 THEN 'failed' WHEN i % 13 = 0 THEN 'refunded' ELSE 'succeeded' END, 'card',
              CASE WHEN i % 3 <> 0 THEN 'visa' ELSE 'mastercard' END, 'c' || (i % 700) || '@example.com',
              CASE WHEN i % 11 = 0 THEN 'card_declined' END,
              to_char((now() AT TIME ZONE 'UTC') - (1 + ((i * 7919) % (365 * 24 * 60))) * interval '1 minute', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         FROM generate_series(0, 4999) AS i`,
      id,
    );
    await t.admin.run(
      `INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at)
       SELECT account_id, mode, currency, v.amount, v.type, p.id,
              to_char(p.created_at::timestamp + interval '2 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), p.created_at
         FROM payments p CROSS JOIN LATERAL (VALUES (p.amount, 'payment'), (-p.fee, 'fee')) AS v(amount, type)
        WHERE p.account_id = ? AND p.status <> 'failed'`,
      id,
    );
    const t0 = performance.now();
    const r = await get(c, '?days=365&tz=Europe/Berlin');
    const ms = performance.now() - t0;
    expect(r.status).toBe(200);
    const rep = KpiReportSchema.parse(r.body);
    const { approved, rejected } = rep.totals.current;
    expect(approved + rejected).toBeGreaterThan(2_000);
    expect(rep.series).toHaveLength(53);
    expect(rep.heatmap.flat().reduce((x, y) => x + y, 0)).toBe(approved);
    expect(rep.customers.unique).toBeLessThanOrEqual(700);
    expect(ms, `report took ${ms.toFixed(0)} ms`).toBeLessThan(500);
  });
});
