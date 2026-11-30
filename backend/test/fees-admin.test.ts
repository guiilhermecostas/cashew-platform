import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, makeApp, signedUp, type TestCtx } from './helpers.js';
import { makeStaff, staffClient, staffLogin, stepUp } from './admin-helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const merchant = async () => {
  const u = await signedUp(t);
  return { ...u, accountId: u.session.account.id as string };
};
const rule = (accountId: string | null, over: Record<string, unknown> = {}) => ({
  accountId,
  method: '*',
  currency: 'USD',
  installments: 0,
  percentBps: 500,
  fixedAmount: 100,
  ...over,
});
const put = (c: Client, body: unknown) => c.put('/api/admin/fees/rules', body);
const rowsOf = (accountId: string) =>
  t.db.all<{ id: string; method: string; currency: string; installments: number; percent_bps: number; fixed_amount: string }>(
    'SELECT id, method, currency, installments, percent_bps, fixed_amount FROM fee_rules WHERE account_id = ? ORDER BY currency, method, installments',
    accountId,
  );
const audit = (type: string, accountId?: string | null) =>
  t.db
    .all<{ meta: string; account_id: string | null }>(
      `SELECT meta, account_id FROM audit_log WHERE type = ?${accountId ? ' AND account_id = ?' : ''} ORDER BY id`,
      ...(accountId ? [type, accountId] : [type]),
    )
    .then((r) => r.map((x) => ({ ...x, meta: JSON.parse(x.meta) })));
const stale = (staffId: string) =>
  t.db.run('UPDATE staff_sessions SET step_up_at = ? WHERE staff_id = ?', new Date(Date.now() - 10 * 60_000).toISOString(), staffId);

describe('platform defaults', () => {
  it('start as the rates that used to be constants, and the schedule they produce says "default"', async () => {
    const { c } = await staffClient(t, 'admin');
    const r = await c.get('/api/admin/fees/defaults');
    expect(r.status).toBe(200);
    const byCurrency = Object.fromEntries(r.body.rules.map((x: { currency: string }) => [x.currency, x]));
    expect(byCurrency.USD).toMatchObject({
      accountId: null,
      method: '*',
      installments: 0,
      percentBps: 290,
      fixedAmount: 30,
      updatedBy: 'System',
    });
    expect(byCurrency.EUR).toMatchObject({ accountId: null, method: '*', installments: 0, percentBps: 150, fixedAmount: 25 });
    expect(r.body.schedule).toHaveLength(8); // 2 currencies × card, Apple Pay, Google Pay + MB WAY (EUR) + Pix (BRL)
    for (const row of r.body.schedule.filter((x: { currency: string }) => x.currency !== 'BRL'))
      expect(row).toMatchObject({ installments: 1, source: 'default' });
    // BRL has no platform rule until staff set one: Pix shows the built-in price, flagged as such
    expect(r.body.schedule.filter((x: { currency: string }) => x.currency === 'BRL')).toEqual([
      { method: 'pix', currency: 'BRL', installments: 1, percentBps: 199, fixedAmount: 0, source: 'fallback', ruleId: null },
    ]);
  });

  it('Pix and BRL belong together: a rule (or a preview) that pairs them any other way is refused, one that fits is saved', async () => {
    const { c } = await staffClient(t, 'admin');
    for (const bad of [
      rule(null, { method: 'pix', currency: 'USD' }),
      rule(null, { method: 'pix', currency: 'EUR' }),
      rule(null, { method: 'card', currency: 'BRL' }),
      rule(null, { method: 'apple_pay', currency: 'BRL' }),
    ]) {
      const r = await put(c, bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(r.body.error.fields.currency).toMatch(/^(Pix is only charged in BRL|BRL payments are only made with Pix)$/);
    }
    for (const q of ['method=pix&currency=USD', 'method=card&currency=BRL'])
      expect((await c.get(`/api/admin/fees/preview?${q}&amount=10000`)).status, q).toBe(400);
    expect((await c.get('/api/admin/fees/preview?method=pix&currency=BRL&amount=10000')).body).toMatchObject({
      fee: 199,
      net: 9_801,
      source: 'fallback',
    });
    // a wildcard on the other side is fine, and a real Pix price replaces the built-in one for payments created afterwards
    const ok = await put(c, rule(null, { method: 'pix', currency: 'BRL', percentBps: 99, fixedAmount: 0 }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await c.get('/api/admin/fees/preview?method=pix&currency=BRL&amount=10000')).body).toMatchObject({
      fee: 99,
      source: 'default',
    });
    expect((await put(c, rule(null, { method: 'pix', currency: '*', percentBps: 120, fixedAmount: 0 }))).status).toBe(200);
    // leave the platform as it was for the tests that follow
    for (const row of await t.db.all<{ id: string }>(
      "SELECT id FROM fee_rules WHERE account_id IS NULL AND (currency = 'BRL' OR method = 'pix')",
    ))
      expect((await c.del(`/api/admin/fees/rules/${row.id}`)).status).toBe(200);
  });

  it('can be edited (and the change is audited with before and after) but the per-currency catch-alls cannot be deleted', async () => {
    const { c, staff } = await staffClient(t, 'admin');
    const before = (await c.get('/api/admin/fees/defaults')).body.rules.find((x: { currency: string }) => x.currency === 'EUR');
    const edited = await put(c, rule(null, { currency: 'EUR', percentBps: 160, fixedAmount: 20 }));
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ id: before.id, percentBps: 160, fixedAmount: 20, updatedBy: 'Test admin' });
    const ev = (await audit('admin.fees.rule_set')).filter((e) => e.meta.ruleId === before.id).at(-1)!;
    expect(ev.meta).toMatchObject({
      staffId: staff.id,
      scope: 'default',
      before: { percentBps: 150, fixedAmount: 25 },
      after: { percentBps: 160, fixedAmount: 20 },
    });
    // restore, then try to delete the catch-all
    await put(c, rule(null, { currency: 'EUR', percentBps: 150, fixedAmount: 25 }));
    const del = await c.del(`/api/admin/fees/rules/${before.id}`);
    expect(del.status).toBe(409);
    expect(await t.db.one('SELECT 1 FROM fee_rules WHERE id = ?', before.id)).toBeTruthy();
  });

  it('a platform rule that is not a catch-all (e.g. cheaper card payments in EUR) can be added and removed', async () => {
    const { c } = await staffClient(t, 'admin');
    const made = await put(c, rule(null, { method: 'card', currency: 'EUR', percentBps: 120, fixedAmount: 20 }));
    expect(made.status).toBe(200);
    const sched = (await c.get('/api/admin/fees/defaults')).body.schedule;
    expect(sched.find((x: { method: string; currency: string }) => x.method === 'card' && x.currency === 'EUR')).toMatchObject({
      percentBps: 120,
      ruleId: made.body.id,
    });
    expect((await c.del(`/api/admin/fees/rules/${made.body.id}`)).status).toBe(200);
    expect(
      (await c.get('/api/admin/fees/defaults')).body.schedule.find(
        (x: { method: string; currency: string }) => x.method === 'card' && x.currency === 'EUR',
      ),
    ).toMatchObject({ percentBps: 150, fixedAmount: 25 });
  });
});

describe("a merchant's own rules", () => {
  it('a new merchant is on the defaults; its own rule then wins over them, only for the currency it names', async () => {
    const m = await merchant();
    const { c, staff } = await staffClient(t, 'admin');
    const start = await c.get(`/api/admin/merchants/${m.accountId}/fees`);
    expect(start.status).toBe(200);
    expect(start.body).toMatchObject({ accountId: m.accountId, rules: [] });
    // BRL (Pix) has no platform rule until staff set one: it shows the built-in price; every other row is a platform default
    for (const row of start.body.schedule) expect(row.source).toBe(row.currency === 'BRL' ? 'fallback' : 'default');

    const set = await put(c, rule(m.accountId));
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({
      accountId: m.accountId,
      method: '*',
      currency: 'USD',
      installments: 0,
      percentBps: 500,
      fixedAmount: 100,
    });
    expect(set.body.id).toMatch(/^fee_/);

    const after = (await c.get(`/api/admin/merchants/${m.accountId}/fees`)).body;
    expect(after.rules).toHaveLength(1);
    for (const row of after.schedule) {
      if (row.currency === 'USD') expect(row).toMatchObject({ percentBps: 500, fixedAmount: 100, source: 'merchant', ruleId: set.body.id });
      else if (row.currency === 'BRL') expect(row).toMatchObject({ method: 'pix', percentBps: 199, fixedAmount: 0, source: 'fallback' });
      else expect(row).toMatchObject({ percentBps: 150, fixedAmount: 25, source: 'default' });
    }
    const ev = await audit('admin.fees.rule_set', m.accountId);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.meta).toEqual({
      staffId: staff.id,
      ruleId: set.body.id,
      scope: 'merchant',
      before: null,
      after: { method: '*', currency: 'USD', installments: 0, percentBps: 500, fixedAmount: 100 },
    });
    expect(JSON.stringify(ev)).not.toContain('@'); // ids and rates only: no e-mail address, no name
  });

  it('setting a rule is an upsert: the same key keeps one row and one id; identical values change nothing and are not audited again', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    const a = await put(c, rule(m.accountId));
    const b = await put(c, rule(m.accountId));
    expect(b.body.id).toBe(a.body.id);
    expect(await rowsOf(m.accountId)).toHaveLength(1);
    expect(await audit('admin.fees.rule_set', m.accountId)).toHaveLength(1);
    const changed = await put(c, rule(m.accountId, { percentBps: 450, fixedAmount: 50 }));
    expect(changed.body).toMatchObject({ id: a.body.id, percentBps: 450, fixedAmount: 50 });
    expect(await rowsOf(m.accountId)).toHaveLength(1);
    const ev = await audit('admin.fees.rule_set', m.accountId);
    expect(ev).toHaveLength(2);
    expect(ev[1]!.meta).toMatchObject({ before: { percentBps: 500, fixedAmount: 100 }, after: { percentBps: 450, fixedAmount: 50 } });
  });

  it('different keys are different rules: per method, currency and installments', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    for (const over of [
      { method: 'card' },
      { method: 'apple_pay' },
      { currency: 'EUR' },
      { method: 'card', installments: 1 },
      { method: 'card', installments: 3 },
      { method: 'card', installments: 12, currency: 'EUR' },
    ])
      expect((await put(c, rule(m.accountId, over))).status, JSON.stringify(over)).toBe(200);
    expect(await rowsOf(m.accountId)).toHaveLength(6);
    const sched = (await c.get(`/api/admin/merchants/${m.accountId}/fees`)).body.schedule as Array<{ installments: number }>;
    expect([...new Set(sched.map((r) => r.installments))].sort((x, y) => x - y)).toEqual([1, 3, 12]); // one row set per installment count that a rule names
  });

  it('concurrent saves of one key leave exactly one rule, holding one of the submitted values, and every winner is audited', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    const values = [100, 200, 300, 400, 500, 600, 700, 800];
    const res = await Promise.all(values.map((v) => put(c, rule(m.accountId, { method: 'card', percentBps: v }))));
    expect(res.map((r) => r.status)).toEqual(values.map(() => 200));
    const rows = await rowsOf(m.accountId);
    expect(rows).toHaveLength(1);
    expect(values).toContain(Number(rows[0]!.percent_bps));
    expect(new Set(res.map((r) => r.body.id)).size).toBe(1);
    expect((await audit('admin.fees.rule_set', m.accountId)).length).toBeGreaterThanOrEqual(1);
  });

  it('deleting returns the merchant to the default rate; deleting twice is a 404', async () => {
    const m = await merchant();
    const { c, staff } = await staffClient(t, 'admin');
    const set = await put(c, rule(m.accountId));
    expect((await c.del(`/api/admin/fees/rules/${set.body.id}`)).status).toBe(200);
    expect((await c.get(`/api/admin/merchants/${m.accountId}/fees`)).body.rules).toEqual([]);
    expect((await c.del(`/api/admin/fees/rules/${set.body.id}`)).status).toBe(404);
    const ev = await audit('admin.fees.rule_deleted', m.accountId);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.meta).toMatchObject({
      staffId: staff.id,
      ruleId: set.body.id,
      scope: 'merchant',
      before: { percentBps: 500, fixedAmount: 100 },
    });
  });

  it('an unknown merchant is a 404 and creates nothing; ids of the wrong shape never reach the database', async () => {
    const { c } = await staffClient(t, 'admin');
    const ghost = 'acct_AAAAAAAAAAAAAAAAAAAAAA';
    expect((await put(c, rule(ghost))).status).toBe(404);
    expect(await rowsOf(ghost)).toHaveLength(0);
    expect((await c.get(`/api/admin/merchants/${ghost}/fees`)).status).toBe(404);
    expect((await c.get('/api/admin/merchants/not-an-id/fees')).status).toBe(404);
    expect((await c.get(`/api/admin/merchants/${encodeURIComponent("acct_'; DROP TABLE fee_rules;--")}/fees`)).status).toBe(404);
    for (const id of ['x', 'fee_', "fee_'; DROP TABLE fee_rules;--", 'FEE_AAAAAAAAAAAAAAAAAAAAAA', 'fee_' + 'a'.repeat(60)])
      expect((await c.del(`/api/admin/fees/rules/${encodeURIComponent(id)}`)).status, id).toBe(404);
    expect((await c.del('/api/admin/fees/rules/fee_AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404); // well-formed, not there
    expect(await t.db.one('SELECT 1 FROM fee_rules WHERE id = ?', 'fee_default_usd')).toBeTruthy();
  });

  it("rules die with the merchant's account (cascade), the defaults stay", async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    await put(c, rule(m.accountId));
    await t.admin.run('DELETE FROM accounts WHERE id = ?', m.accountId);
    expect(await rowsOf(m.accountId)).toHaveLength(0);
    expect(
      Number((await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM fee_rules WHERE account_id IS NULL'))!.n),
    ).toBeGreaterThanOrEqual(2);
  });
});

describe('validation: every limit is enforced, and nothing else can be set', () => {
  it('refuses out-of-range, non-integer, wrong-type and unknown values with 400 (and stores nothing)', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    const bad: Array<Record<string, unknown>> = [
      { percentBps: -1 },
      { percentBps: 5_001 },
      { percentBps: 12.5 },
      { percentBps: '500' },
      { percentBps: null },
      { percentBps: Number.MAX_SAFE_INTEGER },
      { fixedAmount: -1 },
      { fixedAmount: 100_001 },
      { fixedAmount: 0.5 },
      { fixedAmount: '100' },
      { installments: -1 },
      { installments: 25 },
      { installments: 1.5 },
      { method: 'bitcoin' },
      { method: '' },
      { method: 'CARD' },
      { currency: 'GBP' },
      { currency: 'usd' },
      { accountId: 'acct_short' },
      { accountId: 'nonsense' },
      { accountId: 12 },
      { updatedBy: 'stf_x' }, // mass assignment
      { id: 'fee_x' },
      { source: 'merchant' },
    ];
    for (const over of bad) expect((await put(c, rule(m.accountId, over))).status, JSON.stringify(over)).toBe(400);
    for (const missing of ['accountId', 'method', 'currency', 'installments', 'percentBps', 'fixedAmount']) {
      const body: Record<string, unknown> = rule(m.accountId);
      delete body[missing];
      expect((await put(c, body)).status, `missing ${missing}`).toBe(400);
    }
    for (const body of [null, []]) expect((await put(c, body)).status).toBe(400);
    expect(await rowsOf(m.accountId)).toHaveLength(0);
  });

  it('accepts the limits themselves', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    expect((await put(c, rule(m.accountId, { percentBps: 5_000, fixedAmount: 100_000, installments: 24 }))).status).toBe(200);
    expect((await put(c, rule(m.accountId, { currency: 'EUR', percentBps: 0, fixedAmount: 0 }))).status).toBe(200);
  });

  it('the database refuses what the API refuses (checks on the table itself)', async () => {
    const m = await merchant();
    const bad = (percent: number, fixed: number, installments = 0, method = '*', currency = 'USD') =>
      t.db.run(
        "INSERT INTO fee_rules (id, account_id, method, currency, installments, percent_bps, fixed_amount, created_at, updated_at) VALUES (?,?,?,?,?,?,?,'x','x')",
        `fee_t${Math.random().toString(36).slice(2, 10)}`,
        m.accountId,
        method,
        currency,
        installments,
        percent,
        fixed,
      );
    await expect(bad(5_001, 0)).rejects.toThrow();
    await expect(bad(-1, 0)).rejects.toThrow();
    await expect(bad(0, 100_001)).rejects.toThrow();
    await expect(bad(0, -1)).rejects.toThrow();
    await expect(bad(0, 0, 25)).rejects.toThrow();
    await expect(bad(0, 0, 0, 'Not A Method')).rejects.toThrow();
    await expect(bad(0, 0, 0, '*', 'GBP')).rejects.toThrow();
    await bad(100, 0); // a valid one works…
    await expect(bad(200, 0)).rejects.toThrow(); // …and a second rule with the same key is refused by the unique index
  });
});

describe('who may change what a merchant is charged', () => {
  it('writes need a fresh authenticator code, an admin, the Origin and the CSRF token', async () => {
    const m = await merchant();
    const admin = await makeStaff(t, 'admin');
    const { c } = await staffLogin(t, admin);
    // a code was entered at sign-in: allowed now; ten minutes later: refused until a new code is given
    const ok = await put(c, rule(m.accountId));
    expect(ok.status).toBe(200);
    await stale(admin.id);
    const refused = await put(c, rule(m.accountId, { percentBps: 400 }));
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('recent_auth_required');
    expect((await c.del(`/api/admin/fees/rules/${ok.body.id}`)).body.error.code).toBe('recent_auth_required');
    expect((await rowsOf(m.accountId))[0]).toMatchObject({ percent_bps: 500 }); // untouched
    await stepUp(t, c, admin);
    expect((await put(c, rule(m.accountId, { percentBps: 400 }))).status).toBe(200);

    // CSRF and Origin
    const noToken = await c.req('PUT', '/api/admin/fees/rules', rule(m.accountId, { percentBps: 300 }), { 'x-csrf-token': 'wrong' });
    expect(noToken.status).toBe(403);
    expect(noToken.body.error.code).toBe('csrf_invalid');
    const evil = new Client(t.app, { origin: 'https://evil.example' });
    evil.cookie = c.cookie;
    evil.csrf = c.csrf;
    const foreign = await put(evil, rule(m.accountId, { percentBps: 300 }));
    expect(foreign.status).toBe(403);
    expect((await rowsOf(m.accountId))[0]).toMatchObject({ percent_bps: 400 });
  });

  it('support and reviewer can read everything about fees but change nothing', async () => {
    const m = await merchant();
    const admin = await staffClient(t, 'admin');
    const made = await put(admin.c, rule(m.accountId));
    for (const role of ['support', 'reviewer'] as const) {
      const { c } = await staffClient(t, role);
      expect((await c.get('/api/admin/fees/defaults')).status).toBe(200);
      expect((await c.get(`/api/admin/merchants/${m.accountId}/fees`)).status).toBe(200);
      expect((await c.get(`/api/admin/fees/preview?method=card&currency=USD&amount=10000&accountId=${m.accountId}`)).status).toBe(200);
      const w = await put(c, rule(m.accountId, { percentBps: 1 }));
      expect(w.status, role).toBe(403);
      expect(w.body.error.code).toBe('forbidden');
      expect((await c.del(`/api/admin/fees/rules/${made.body.id}`)).status).toBe(403);
    }
    expect((await rowsOf(m.accountId))[0]).toMatchObject({ percent_bps: 500 });
  });

  it('a merchant (or nobody) cannot reach the staff fee API, and a merchant session never edits fees', async () => {
    const m = await merchant();
    expect((await m.c.get('/api/admin/fees/defaults')).status).toBe(401);
    expect((await m.c.put('/api/admin/fees/rules', rule(m.accountId))).status).toBe(401);
    expect((await new Client(t.app).get('/api/admin/fees/defaults')).status).toBe(401);
    expect(await rowsOf(m.accountId)).toHaveLength(0);
  });
});

describe('fee preview (what a payment would be charged right now)', () => {
  it('uses the very same rule lookup and arithmetic as a real payment: percentage first, then the fixed part', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    const q = (extra = '') => `/api/admin/fees/preview?method=card&currency=USD&amount=10000${extra}`;
    expect((await c.get(q())).body).toEqual({
      amount: 10_000,
      fee: 320,
      net: 9_680,
      percentBps: 290,
      fixedAmount: 30,
      source: 'default',
      ruleId: expect.any(String),
    });
    const set = await put(c, rule(m.accountId, { percentBps: 500, fixedAmount: 100 }));
    const withMerchant = await c.get(q(`&accountId=${m.accountId}`));
    expect(withMerchant.body).toEqual({
      amount: 10_000,
      fee: 600,
      net: 9_400,
      percentBps: 500,
      fixedAmount: 100,
      source: 'merchant',
      ruleId: set.body.id,
    });
    // the platform price is unchanged for anyone else, and without a merchant the platform rate applies
    expect((await c.get(q())).body.fee).toBe(320);
    // installments: a rule for 3 applies to 3 only
    await put(c, rule(m.accountId, { method: 'card', installments: 3, percentBps: 900, fixedAmount: 0 }));
    expect((await c.get(q(`&accountId=${m.accountId}&installments=3`))).body).toMatchObject({ fee: 900, percentBps: 900 });
    expect((await c.get(q(`&accountId=${m.accountId}&installments=2`))).body).toMatchObject({ fee: 600, percentBps: 500 });
    expect((await c.get(q(`&accountId=${m.accountId}`))).body.fee).toBe(600);
  });

  it('refuses bad parameters (400) and unknown merchants (404), and changes nothing', async () => {
    const { c } = await staffClient(t, 'admin');
    for (const qs of [
      'method=card&currency=USD&amount=0',
      'method=card&currency=USD&amount=-5',
      'method=card&currency=USD&amount=100000000', // above MAX_CHARGE
      'method=card&currency=USD&amount=12.5',
      'method=card&currency=USD&amount=abc',
      'method=card&currency=GBP&amount=100',
      'method=bitcoin&currency=USD&amount=100',
      'method=*&currency=USD&amount=100',
      'method=card&currency=USD&amount=100&installments=0',
      'method=card&currency=USD&amount=100&installments=25',
      'method=card&currency=USD&amount=100&extra=1',
      'currency=USD&amount=100',
      'method=card&currency=USD&amount=100&accountId=nope',
    ])
      expect((await c.get(`/api/admin/fees/preview?${qs}`)).status, qs).toBe(400);
    expect((await c.get('/api/admin/fees/preview?method=card&currency=USD&amount=100&accountId=acct_AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(
      404,
    );
  });

  it('a one-cent payment is charged at most one cent', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    await put(c, rule(m.accountId, { percentBps: 5_000, fixedAmount: 100_000 }));
    expect((await c.get(`/api/admin/fees/preview?method=card&currency=USD&amount=1&accountId=${m.accountId}`)).body).toMatchObject({
      fee: 1,
      net: 0,
    });
  });
});

describe('what a merchant sees of its own pricing (GET /api/account/pricing)', () => {
  it('is its own price list only: custom for the one who has a rule, default for the other, and no internals', async () => {
    const a = await merchant();
    const b = await merchant();
    const { c } = await staffClient(t, 'admin');
    await put(c, rule(a.accountId, { method: 'card', percentBps: 500, fixedAmount: 100 }));

    const mine = await a.c.get('/api/account/pricing');
    expect(mine.status).toBe(200);
    const card = mine.body.data.find(
      (r: { method: string; currency: string; installments: number }) =>
        r.method === 'card' && r.currency === 'USD' && r.installments === 1,
    );
    expect(card).toEqual({ method: 'card', currency: 'USD', installments: 1, percentBps: 500, fixedAmount: 100 });
    expect(
      mine.body.data.find((r: { method: string; currency: string }) => r.method === 'apple_pay' && r.currency === 'USD'),
    ).toMatchObject({ percentBps: 290, fixedAmount: 30 });

    const theirs = await b.c.get('/api/account/pricing');
    expect(theirs.body.data.find((r: { method: string; currency: string }) => r.method === 'card' && r.currency === 'USD')).toMatchObject({
      percentBps: 290,
      fixedAmount: 30,
    });

    // nothing internal, nothing about anyone else
    const text = JSON.stringify(mine.body);
    for (const secret of [a.accountId, b.accountId, 'fee_', 'ruleId', 'source', 'scope', 'updatedBy', 'accountId'])
      expect(text, secret).not.toContain(secret);
    for (const row of mine.body.data)
      expect(Object.keys(row).sort()).toEqual(['currency', 'fixedAmount', 'installments', 'method', 'percentBps']);
  });

  it('needs a signed-in merchant', async () => {
    expect((await new Client(t.app).get('/api/account/pricing')).status).toBe(401);
    const { c } = await staffClient(t, 'admin'); // a staff cookie is not a merchant session
    expect((await c.get('/api/account/pricing')).status).toBe(401);
  });

  it('follows a change at once, and goes back to the defaults when the custom rule is removed', async () => {
    const m = await merchant();
    const { c } = await staffClient(t, 'admin');
    const price = async () =>
      (await m.c.get('/api/account/pricing')).body.data.find(
        (r: { method: string; currency: string; installments: number }) =>
          r.method === 'google_pay' && r.currency === 'EUR' && r.installments === 1,
      );
    expect(await price()).toMatchObject({ percentBps: 150, fixedAmount: 25 });
    const set = await put(c, rule(m.accountId, { currency: 'EUR', percentBps: 100, fixedAmount: 10 }));
    expect(await price()).toMatchObject({ percentBps: 100, fixedAmount: 10 });
    await c.del(`/api/admin/fees/rules/${set.body.id}`);
    expect(await price()).toMatchObject({ percentBps: 150, fixedAmount: 25 });
  });
});
