import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KPI_CSV_ROW_CAP, KPI_REPORT_SCHEMAS, KPI_REPORT_TOPICS } from '@cashew/shared';
import { CSV_COLUMNS, csvCell, reportToCsv } from '../src/modules/kpi/reports/csv.js';
import { AccountLimiter } from '../src/modules/kpi/reports/routes.js';
import { Client, approvedUser, makeApp, signedUp, type TestCtx } from './helpers.js';
import { pay, refund } from './kpi-fixture.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const RANGE = 'from=2026-03-02&to=2026-03-15&tz=UTC&compare=previous';
async function withData() {
  const u = await signedUp(t);
  const a = u.session.account.id as string;
  await pay(t, a, { at: '2026-03-02T10:00:00.000Z', amount: 10_000, fee: 300, email: 'a@x.test', bps: 290, fixed: 30 });
  await pay(t, a, { at: '2026-03-03T09:00:00.000Z', amount: 20_000, fee: 600, brand: 'mastercard', email: 'b@x.test' });
  await pay(t, a, { at: '2026-03-04T09:00:00.000Z', amount: 5_000, status: 'failed', email: 'c@x.test' });
  const r = await pay(t, a, { at: '2026-03-05T09:00:00.000Z', amount: 8_000, fee: 240, status: 'refunded', email: 'd@x.test' });
  await refund(t, a, r, 8_000, '2026-03-06T09:00:00.000Z');
  return { ...u, a };
}

describe('GET /api/kpi/<topic>', () => {
  it('needs a session: every topic answers 401 without one', async () => {
    const c = new Client(t.app);
    for (const topic of KPI_REPORT_TOPICS) expect((await c.get(`/api/kpi/${topic}?${RANGE}`)).status, topic).toBe(401);
  });

  it("every topic answers 200 with a body that matches its schema, uncached, for the session's own account", async () => {
    const u = await withData();
    for (const topic of KPI_REPORT_TOPICS) {
      const r = await u.c.get(`/api/kpi/${topic}?${RANGE}`);
      expect(r.status, topic).toBe(200);
      expect(r.headers['cache-control'], topic).toBe('no-store');
      expect(r.headers['content-type'], topic).toMatch(/application\/json/);
      expect(() => KPI_REPORT_SCHEMAS[topic].parse(r.body), topic).not.toThrow();
      expect(r.body.meta.topic).toBe(topic);
    }
    const sales = (await u.c.get(`/api/kpi/sales?${RANGE}`)).body;
    expect(sales.totals.current).toEqual({ gross: 38_000, fees: 1_140, approved: 3, rejected: 1 });
  });

  it('refuses malformed, out-of-range and foreign parameters with a 400 and a field message', async () => {
    const u = await withData();
    const bad = async (qs: string) => (await u.c.get(`/api/kpi/sales?${qs}`)).status;
    expect(await bad('from=2026-03-15&to=2026-03-02')).toBe(400);
    expect(await bad('from=2025-01-01&to=2026-03-15')).toBe(400); // over 400 days
    expect(await bad('from=2026-02-30&to=2026-03-15')).toBe(400);
    expect(await bad(`${RANGE}&accountId=acct_other`)).toBe(400); // the account comes from the session only
    expect(await bad(`${RANGE}&minAmount=-5`)).toBe(400);
    expect(await bad(`${RANGE}&minAmount=9&maxAmount=1`)).toBe(400);
    expect(await bad(`${RANGE}&method=cheque`)).toBe(400);
    expect(await bad(`${RANGE}&tz=${encodeURIComponent("UTC'; DROP TABLE payments;--")}`)).toBe(400);
    expect(await bad('')).toBe(400); // from and to are required
    const r = await u.c.get(`/api/kpi/sales?from=2026-03-15&to=2026-03-02`);
    expect(r.body.error.code).toBe('validation_error');
    expect(r.body.error.fields.to).toMatch(/must not be before/);
    const c = await u.c.get(`/api/kpi/compare?${RANGE}&metric=gross;DROP`);
    expect(c.status).toBe(400);
  });

  it('live mode is refused until the identity is verified, exactly like the overview; test mode works', async () => {
    const u = await signedUp(t);
    expect((await u.c.get(`/api/kpi/sales?${RANGE}&mode=live`)).status).toBe(403);
    expect((await u.c.get(`/api/kpi/sales?${RANGE}&mode=test`)).status).toBe(200);
    const ok = await approvedUser(t);
    await pay(t, ok.session.account.id, { at: '2026-03-03T09:00:00.000Z', amount: 99_000, mode: 'live', fee: 1_000 });
    await pay(t, ok.session.account.id, { at: '2026-03-03T09:00:00.000Z', amount: 1_000, mode: 'test' });
    const live = await ok.c.get(`/api/kpi/sales?${RANGE}&mode=live`);
    const test = await ok.c.get(`/api/kpi/sales?${RANGE}&mode=test`);
    expect(live.body.totals.current.gross).toBe(99_000);
    expect(test.body.totals.current.gross).toBe(1_000); // the two modes never mix
  });

  it("one merchant never sees another one's figures", async () => {
    const mine = await withData();
    const other = await signedUp(t);
    const r = await other.c.get(`/api/kpi/sales?${RANGE}`);
    expect(r.body.totals.current).toEqual({ gross: 0, fees: 0, approved: 0, rejected: 0 });
    expect(JSON.stringify((await other.c.get(`/api/kpi/customers?${RANGE}`)).body)).not.toContain('x.test');
    expect((await mine.c.get(`/api/kpi/sales?${RANGE}`)).body.totals.current.gross).toBe(38_000);
  });

  it('writes nothing: the data is the same before and after a round of every report', async () => {
    const u = await withData();
    const count = async () =>
      (await t.db.one<{ n: number }>(
        'SELECT (SELECT COUNT(*) FROM payments) + (SELECT COUNT(*) FROM ledger_entries) + (SELECT COUNT(*) FROM audit_log) AS n',
      ))!.n;
    const before = await count();
    for (const topic of KPI_REPORT_TOPICS) await u.c.get(`/api/kpi/${topic}?${RANGE}`);
    expect(await count()).toBe(before);
  });
});

describe('CSV export', () => {
  it('is an attachment with a safe name, long form, amounts in major units, and follows the same filters', async () => {
    const u = await withData();
    const r = await u.c.raw(`/api/kpi/sales?${RANGE}&format=csv`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(r.headers['content-disposition']).toBe('attachment; filename="kpi-sales-2026-03-02_2026-03-15-USD-test.csv"');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['cache-control']).toBe('no-store');
    const text = r.body.toString('utf8');
    const [head, ...lines] = text.trim().split('\r\n');
    expect(head).toBe(CSV_COLUMNS.join(','));
    expect(lines).toContain('totals,current,all,gross,money,380.00'); // 38_000 minor units
    expect(lines).toContain('series,current,2026-03-02,gross,money,100.00');
    expect(lines).toContain('byMethod,current,card,approved,count,3');
    const filtered = (await u.c.raw(`/api/kpi/sales?${RANGE}&format=csv&brand=mastercard`)).body.toString('utf8');
    expect(filtered).toContain('totals,current,all,gross,money,200.00');
    const cmp = (await u.c.raw(`/api/kpi/compare?${RANGE}&format=csv&metric=approval_rate&dimension=total`)).body.toString('utf8');
    expect(cmp).toContain('rows,current,all,approval_rate,rate,0.7500'); // 3 approved of 4 attempts
  });

  it('neutralises anything a spreadsheet would run as a formula, and quotes what needs quotes', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe('"\'=HYPERLINK(""http://evil"")"');
    expect(csvCell('+1+1')).toBe("'+1+1");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tcmd')).toBe("'\tcmd");
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell(-5)).toBe('-5'); // a number stays a number
    expect(csvCell(null)).toBe('');
  });

  it('caps the rows and says so', () => {
    const series = Array.from({ length: KPI_CSV_ROW_CAP + 10 }, (_, i) => ({ date: `d${i}`, count: i }));
    const { text, truncated } = reportToCsv({ meta: {}, series });
    expect(truncated).toBe(true);
    expect(text.trim().split('\r\n')).toHaveLength(KPI_CSV_ROW_CAP + 1); // header + capped rows
    expect(reportToCsv({ meta: {}, series: series.slice(0, 5) }).truncated).toBe(false);
  });

  it('never writes free text from the data: only the numbers of a report reach a cell', () => {
    const { text } = reportToCsv({ meta: { topic: 'sales' }, byMethod: [{ key: '=evil', gross: 100, previous: null }] });
    expect(text).toContain("'=evil"); // even a hostile key is neutralised
    expect(text).not.toMatch(/^=/m);
  });
});

describe('per-account allowance', () => {
  it('lets an account ask max times per window, tells it how long to wait, and keeps accounts apart', () => {
    const l = new AccountLimiter(3, 60_000);
    const t0 = 1_000_000;
    expect([l.take('a', t0), l.take('a', t0 + 1), l.take('a', t0 + 2)]).toEqual([0, 0, 0]);
    expect(l.take('a', t0 + 3)).toBe(60); // wait for the first one to age out
    expect(l.take('b', t0 + 3)).toBe(0);
    expect(l.take('a', t0 + 30_000)).toBe(30);
    expect(l.take('a', t0 + 60_001)).toBe(0); // the window has slid
  });
  it('forgets idle accounts instead of growing without bound', () => {
    const l = new AccountLimiter(1, 1_000);
    for (let i = 0; i < 10_050; i++) l.take(`acct_${i}`, 0);
    l.take('late', 5_000);
    expect((l as unknown as { hits: Map<string, number[]> }).hits.size).toBeLessThan(10_050);
  });
});
