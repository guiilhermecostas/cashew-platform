import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KPI_REPORT_TOPICS } from '@cashew/shared';
import { makeApp, signedUp, type TestCtx } from './helpers.js';

/**
 * Performance check of the KPI reports on a large account. Skipped unless KPI_PERF=1 (it seeds ~100k payments):
 *   KPI_PERF=1 npx vitest run test/kpi-reports-perf.test.ts        (KPI_PERF_BUDGET_MS=3000 on a busy machine)
 * Every report must answer inside the budget (a second by default) and the main statement must use the account/mode/created_at index.
 */
const run = process.env.KPI_PERF === '1' ? describe : describe.skip;
let t: TestCtx;
beforeAll(async () => {
  if (process.env.KPI_PERF === '1') t = await makeApp();
});
afterAll(async () => {
  if (t) await t.app.close();
});

run('KPI reports on 100k payments', () => {
  it('answers every topic fast (a year, and a month) and plans the payment scan on idx_payments_acct', async () => {
    const u = await signedUp(t);
    const a = u.session.account.id as string;
    const N = 100_000;
    const iso =
      "to_char((timestamp '2026-03-15 12:00:00' - g * interval '5 minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')";
    // seeded in chunks, one statement each (payments and their ledger entries together): every statement stays well inside the 15 s timeout of the application role
    const CHUNK = 10_000;
    for (let from = 1; from <= N; from += CHUNK) {
      const to = Math.min(N, from + CHUNK - 1);
      await t.db.run(
        `WITH ins AS (
           INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, card_brand, customer_email, failure_code, created_at, fee_percent_bps, fee_fixed)
           SELECT 'pay_perf' || g, ?, 'test', 1000 + (g * 37) % 20000, 'USD', 30, 970, CASE WHEN g % 10 = 0 THEN 'failed' WHEN g % 97 = 0 THEN 'refunded' ELSE 'succeeded' END,
                  CASE WHEN g % 4 = 0 THEN 'apple_pay' ELSE 'card' END, CASE g % 3 WHEN 0 THEN 'visa' WHEN 1 THEN 'mastercard' ELSE NULL END,
                  'cust' || (g % 6000) || '@x.test', CASE WHEN g % 10 = 0 THEN 'card_declined' END, ${iso}, 290, 30
             FROM generate_series(${from}, ${to}) g
           RETURNING id, account_id, mode, currency, amount, status, created_at),
         paid AS (
           INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at)
           SELECT account_id, mode, currency, amount, 'payment', id, created_at, created_at FROM ins WHERE status <> 'failed' RETURNING 1)
         INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at)
         SELECT account_id, mode, currency, -amount, 'refund', id, created_at, created_at FROM ins WHERE status = 'refunded'`,
        a,
      );
    }
    await t.db.run('ANALYZE payments');
    await t.db.run('ANALYZE ledger_entries');

    const timings: Record<string, number> = {};
    for (const [label, qs] of [
      ['year', 'from=2025-03-16&to=2026-03-15&compare=previous&tz=Europe/Berlin'],
      ['month', 'from=2026-02-14&to=2026-03-15&compare=year&tz=America/Sao_Paulo'],
    ] as const)
      for (const topic of KPI_REPORT_TOPICS) {
        const t0 = performance.now();
        const r = await u.c.get(`/api/kpi/${topic}?${qs}`);
        timings[`${topic}/${label}`] = Math.round(performance.now() - t0);
        expect(r.status, `${topic}/${label}`).toBe(200);
      }
    console.log('KPI report timings (ms):', JSON.stringify(timings));
    // The budget is opt-in tunable: a busy machine (many suites at once) can be several times slower than an idle one.
    const budget = Number(process.env.KPI_PERF_BUDGET_MS ?? 1_000);
    for (const [k, ms] of Object.entries(timings)) expect(ms, k).toBeLessThan(budget);

    const plan = (
      await t.db.all<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT to_char(date_trunc('day', created_at::timestamptz AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS d, SUM(amount) FROM payments
          WHERE account_id = ? AND mode = 'test' AND currency = 'USD' AND created_at >= '2026-02-14T00:00:00.000Z' AND created_at < '2026-03-16T00:00:00.000Z' GROUP BY 1`,
        a,
      )
    )
      .map((r) => r['QUERY PLAN'])
      .join('\n');
    console.log(plan);
    expect(plan).toMatch(/idx_payments_acct/);
  }, 600_000);
});
