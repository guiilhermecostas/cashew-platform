import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, makeApp, signedUp, type TestCtx } from './helpers.js';
import { livePayment, makeStaff, pendingMerchant, staffClient, staffLogin, stepUp } from './admin-helpers.js';
import { recordPayment } from '../src/modules/payments/payments.js';

let t: TestCtx;
let admin: Awaited<ReturnType<typeof staffClient>>;
const merchants: { accountId: string; email: string }[] = [];
beforeAll(async () => {
  t = await makeApp();
  admin = await staffClient(t, 'admin');
  for (let i = 0; i < 5; i++) {
    const u = await signedUp(t);
    merchants.push({ accountId: u.session.account.id, email: u.email });
  }
});
afterAll(async () => {
  await t.app.close();
});

type Page = { data: { [k: string]: unknown }[]; nextCursor: string | null };
/** Reads every page (limit per page) and returns all rows in order. */
async function walk(c: Client, url: string, limit: number): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 100; i++) {
    const sep = url.includes('?') ? '&' : '?';
    const r: { status: number; body: Page } = await c.get(
      `${url}${sep}limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.length).toBeLessThanOrEqual(limit);
    rows.push(...r.body.data);
    cursor = r.body.nextCursor;
    if (!cursor) return rows;
  }
  throw new Error('pagination never ended');
}

describe('overview', () => {
  it('counts merchants and queues, and sums LIVE succeeded payments of the last 30 days per currency', async () => {
    const m = merchants[0]!;
    const day = 86_400_000;
    await livePayment(t, m.accountId, 10_000, { currency: 'USD' });
    await livePayment(t, m.accountId, 4_000, { currency: 'EUR' });
    await livePayment(t, m.accountId, 777, { currency: 'USD', at: new Date(Date.now() - 31 * day) }); // too old
    await livePayment(t, m.accountId, 888, { currency: 'USD', outcome: 'failed' }); // failed
    await recordPayment(t.app.ctx, { accountId: m.accountId, mode: 'test', amount: 99_999, currency: 'USD', outcome: 'succeeded' }); // test mode
    const before = (await admin.c.get('/api/admin/overview')).body;
    const total = (await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM accounts'))!.n;
    expect(before.merchants.total).toBe(Number(total));
    expect(before.merchants.newLast7Days).toBe(Number(total));
    expect(before.merchants.verified).toBe(0);
    const usd = before.volume30d.find((v: { currency: string }) => v.currency === 'USD');
    const eur = before.volume30d.find((v: { currency: string }) => v.currency === 'EUR');
    expect(usd).toMatchObject({ payments: 1, amount: 10_000 });
    expect(usd.fees).toBeGreaterThan(0);
    expect(eur).toMatchObject({ payments: 1, amount: 4_000 });
    // the chart's series: the same payments per UTC day and currency, aggregates only (nothing that identifies a merchant or a customer)
    const today = new Date().toISOString().slice(0, 10);
    expect(before.series30d).toEqual(
      expect.arrayContaining([
        { date: today, currency: 'USD', payments: 1, amount: 10_000 },
        { date: today, currency: 'EUR', payments: 1, amount: 4_000 },
      ]),
    );
    expect(before.series30d.every((d: { date: string }) => /^\d{4}-\d{2}-\d{2}$/.test(d.date))).toBe(true);
    for (const d of before.series30d) expect(Object.keys(d).sort()).toEqual(['amount', 'currency', 'date', 'payments']);
    const sum = (c: string) =>
      before.series30d.filter((d: { currency: string }) => d.currency === c).reduce((a: number, d: { amount: number }) => a + d.amount, 0);
    expect(sum('USD')).toBe(usd.amount); // the series adds up to the totals: the too-old, failed and test payments are in neither
    expect(sum('EUR')).toBe(eur.amount);

    const p = await pendingMerchant(t);
    const after = (await admin.c.get('/api/admin/overview')).body;
    expect(after.queues.verificationsPending).toBe(before.queues.verificationsPending + 1);
    expect(after.merchants.total).toBe(before.merchants.total + 1);
    expect(p.accountId).toBeTruthy();
  });
});

describe('merchants', () => {
  it('walks every merchant exactly once, newest first, whatever the page size', async () => {
    const total = Number((await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM accounts'))!.n);
    for (const size of [1, 2, 3, 100]) {
      const rows = await walk(admin.c, '/api/admin/merchants', size);
      expect(rows, `size ${size}`).toHaveLength(total);
      expect(new Set(rows.map((r) => r.accountId)).size).toBe(total);
      const times = rows.map((r) => r.createdAt as string);
      expect([...times].sort().reverse()).toEqual(times);
    }
  });

  it('a page boundary survives new sign-ups in between (no row repeated or skipped)', async () => {
    const first = await admin.c.get('/api/admin/merchants?limit=2');
    await signedUp(t); // a newer merchant appears after page 1 was read
    const second = await admin.c.get(`/api/admin/merchants?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`);
    const ids = [...first.body.data, ...second.body.data].map((r: { accountId: string }) => r.accountId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('filters by verification status and searches e-mail, name and account id, in any case and in part', async () => {
    const m = merchants[1]!;
    const byMail = await admin.c.get(`/api/admin/merchants?q=${encodeURIComponent(m.email.toUpperCase())}`);
    expect(byMail.body.data.map((r: { accountId: string }) => r.accountId)).toEqual([m.accountId]);
    const part = await admin.c.get(`/api/admin/merchants?q=${encodeURIComponent(m.email.split('@')[0]!.slice(2, 9))}`);
    expect(part.body.data.map((r: { accountId: string }) => r.accountId)).toContain(m.accountId);
    expect((await admin.c.get('/api/admin/merchants?q=lovelace')).body.data.length).toBeGreaterThan(0);
    expect((await admin.c.get('/api/admin/merchants?q=ada%20lovelace')).body.data.length).toBeGreaterThan(0);
    const byId = await admin.c.get(`/api/admin/merchants?q=${m.accountId}`);
    expect(byId.body.data.map((r: { accountId: string }) => r.accountId)).toEqual([m.accountId]);
    const pending = await admin.c.get('/api/admin/merchants?kycStatus=pending_review');
    expect(pending.body.data.every((r: { kycStatus: string }) => r.kycStatus === 'pending_review')).toBe(true);
    expect(pending.body.data.length).toBeGreaterThan(0);
    expect((await admin.c.get('/api/admin/merchants?kycStatus=approved')).body.data).toHaveLength(0);
    expect((await admin.c.get('/api/admin/merchants?q=no-such-merchant-anywhere')).body.data).toEqual([]);
  });

  it('search text is data: wildcards match literally, SQL meta-characters do nothing, odd input is refused cleanly', async () => {
    for (const q of ['%', '_', '\\', '%%', "' OR '1'='1", "'; DROP TABLE accounts; --", '" OR ""="', '\\\\', '%_%', 'a%b']) {
      const r = await admin.c.get(`/api/admin/merchants?q=${encodeURIComponent(q)}`);
      expect(r.status, q).toBe(200);
      expect(r.body.data, q).toEqual([]);
    }
    expect((await admin.c.get(`/api/admin/merchants?q=${'a'.repeat(80)}`)).status).toBe(200);
    for (const q of ['a'.repeat(81), '', '   ', 'bad\u0000char', 'tab\tinside', 'new\nline']) {
      expect((await admin.c.get(`/api/admin/merchants?q=${encodeURIComponent(q)}`)).status, JSON.stringify(q)).toBe(400);
    }
    expect(Number((await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM accounts'))!.n)).toBeGreaterThan(0);
  });

  it('enforces limits, unknown parameters and valid cursors', async () => {
    for (const bad of [
      'limit=0',
      'limit=101',
      'limit=abc',
      'limit=-1',
      'kycStatus=hacked',
      'nope=1',
      'cursor=not-a-cursor',
      `cursor=${Buffer.from('[1,2]').toString('base64url')}`,
      `cursor=${Buffer.from(JSON.stringify(['2025-01-01T00:00:00.000Z', "x'; DROP TABLE accounts;--"])).toString('base64url')}`,
    ])
      expect((await admin.c.get(`/api/admin/merchants?${bad}`)).status, bad).toBe(400);
    expect((await admin.c.get('/api/admin/merchants?limit=100')).status).toBe(200);
    expect((await admin.c.get('/api/admin/merchants?limit=1')).body.data).toHaveLength(1);
  });

  it('shows one merchant in detail: owner, users, payout accounts, live figures, recent payments and activity', async () => {
    const u = await signedUp(t);
    const id = u.session.account.id as string;
    for (let i = 0; i < 12; i++) await livePayment(t, id, 1000 + i);
    await livePayment(t, id, 500, { outcome: 'failed' });
    const r = await admin.c.get(`/api/admin/merchants/${id}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      accountId: id,
      kycStatus: 'not_started',
      owner: { email: u.email, emailVerified: true, mfaEnabled: false },
    });
    expect(r.body.users).toHaveLength(1);
    expect(r.body.recentPayments).toHaveLength(10);
    const usd = r.body.live.find((x: { currency: string }) => x.currency === 'USD');
    expect(usd.payments).toBe(12);
    expect(usd.volume).toBe(Array.from({ length: 12 }, (_, i) => 1000 + i).reduce((a, b) => a + b, 0));
    const ledger = (await t.db.one<{ s: number }>(
      "SELECT SUM(amount) AS s FROM ledger_entries WHERE account_id = ? AND mode = 'live' AND currency = 'USD'",
      id,
    ))!.s;
    expect(usd.balance).toBe(Number(ledger));
    expect(r.body.live.find((x: { currency: string }) => x.currency === 'EUR')).toMatchObject({ payments: 0, volume: 0, balance: 0 });
    expect(r.body.recentActivity.length).toBeGreaterThan(0);
    expect(Object.keys(r.body.recentActivity[0]).sort()).toEqual(['id', 'ip', 'ts', 'type']);
    expect((await admin.c.get('/api/admin/merchants/acct_AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404);
  });
});

describe('payments', () => {
  const owner = () => merchants[2]!;
  const other = () => merchants[3]!;
  let base: Date;
  beforeAll(async () => {
    base = new Date(Date.now() - 3 * 86_400_000);
    // five payments with the SAME timestamp (the cursor must break the tie by id), then a spread of others
    for (let i = 0; i < 5; i++) await livePayment(t, owner().accountId, 2000 + i, { at: base, customerEmail: `tie${i}@shop.test` });
    await livePayment(t, owner().accountId, 3300, {
      currency: 'EUR',
      at: new Date(base.getTime() + 1000),
      customerEmail: 'euro@shop.test',
    });
    await livePayment(t, owner().accountId, 1200, {
      outcome: 'failed',
      failureCode: 'card_declined',
      at: new Date(base.getTime() + 2000),
      customerEmail: 'fail@shop.test',
    });
    await livePayment(t, other().accountId, 7100, { at: new Date(base.getTime() + 3000), customerEmail: 'other@shop.test' });
    await recordPayment(t.app.ctx, {
      accountId: owner().accountId,
      mode: 'test',
      amount: 123,
      currency: 'USD',
      outcome: 'succeeded',
      customerEmail: 'sandbox@shop.test',
    });
  });

  it('lists live payments of every merchant by default, with the merchant on each row; test mode on request', async () => {
    const r = await admin.c.get('/api/admin/payments?limit=100');
    expect(r.status).toBe(200);
    expect(r.body.data.every((p: { mode: string }) => p.mode === 'live')).toBe(true);
    const row = r.body.data.find((p: { customerEmail: string }) => p.customerEmail === 'other@shop.test');
    expect(row).toMatchObject({
      accountId: other().accountId,
      merchantEmail: other().email,
      amount: 7100,
      currency: 'USD',
      status: 'succeeded',
    });
    expect(Object.keys(row)).toEqual(expect.arrayContaining(['id', 'fee', 'net', 'method', 'cardBrand', 'createdAt']));
    const test = await admin.c.get('/api/admin/payments?mode=test');
    expect(test.body.data.map((p: { customerEmail: string }) => p.customerEmail)).toContain('sandbox@shop.test');
    expect(test.body.data.every((p: { mode: string }) => p.mode === 'test')).toBe(true);
  });

  it('walks all pages in a stable order, even with identical timestamps', async () => {
    const all = await walk(admin.c, '/api/admin/payments', 100);
    const small = await walk(admin.c, '/api/admin/payments', 2);
    const one = await walk(admin.c, `/api/admin/payments?accountId=${owner().accountId}`, 1);
    expect(small.map((p) => p.id)).toEqual(all.map((p) => p.id));
    expect(new Set(small.map((p) => p.id)).size).toBe(all.length);
    expect(one.every((p) => p.accountId === owner().accountId)).toBe(true);
    const keys = all.map((p) => `${p.createdAt as string}|${p.id as string}`);
    expect([...keys].sort().reverse()).toEqual(keys);
  });

  it('filters by status, currency, date range, merchant', async () => {
    const q = async (qs: string) =>
      (await admin.c.get(`/api/admin/payments?limit=100&${qs}`)).body.data as {
        status: string;
        currency: string;
        createdAt: string;
        accountId: string;
      }[];
    expect((await q('status=failed')).every((p) => p.status === 'failed')).toBe(true);
    expect((await q('status=failed')).length).toBeGreaterThan(0);
    expect((await q('currency=EUR')).every((p) => p.currency === 'EUR')).toBe(true);
    const from = new Date(base.getTime() - 1).toISOString();
    const to = new Date(base.getTime() + 1500).toISOString(); // exclusive: the failed one (+2 s) and the other merchant's are out
    const ranged = await q(`createdFrom=${encodeURIComponent(from)}&createdTo=${encodeURIComponent(to)}&accountId=${owner().accountId}`);
    expect(ranged).toHaveLength(6);
    expect(ranged.every((p) => p.createdAt >= from && p.createdAt < to)).toBe(true);
    expect(await q('status=refunded')).toEqual([]);
  });

  it('searches by payment id, customer e-mail (part of it), merchant e-mail and account id', async () => {
    const q = async (text: string) =>
      (await admin.c.get(`/api/admin/payments?mode=live&q=${encodeURIComponent(text)}`)).body.data as {
        id: string;
        customerEmail: string;
        accountId: string;
      }[];
    const sample = (await admin.c.get(`/api/admin/payments?accountId=${other().accountId}`)).body.data[0];
    expect((await q(sample.id)).map((p) => p.id)).toEqual([sample.id]);
    expect((await q('TIE3@')).map((p) => p.customerEmail)).toEqual(['tie3@shop.test']);
    expect((await q('shop.test')).length).toBeGreaterThanOrEqual(8);
    expect((await q(other().email)).every((p) => p.accountId === other().accountId)).toBe(true);
    expect((await q(other().accountId)).every((p) => p.accountId === other().accountId)).toBe(true);
    for (const weird of ['%', '_', "' OR 1=1 --", '\\', '%shop%test%x']) expect(await q(weird), weird).toEqual([]);
  });

  it('validates its query', async () => {
    for (const bad of [
      'mode=prod',
      'status=pending',
      'currency=GBP',
      'createdFrom=yesterday',
      'accountId=nope',
      'limit=500',
      'x=1',
      'q=%00',
    ])
      expect((await admin.c.get(`/api/admin/payments?${bad}`)).status, bad).toBe(400);
  });
});

describe('verifications and payout accounts: queues and history', () => {
  it('the verification queue is oldest-first and the history latest-first', async () => {
    const a = await pendingMerchant(t);
    await new Promise((r) => setTimeout(r, 15));
    const b = await pendingMerchant(t);
    const q = (await walk(admin.c, '/api/admin/verifications', 2)).map((r) => r.accountId);
    expect(q.indexOf(a.accountId)).toBeGreaterThanOrEqual(0);
    expect(q.indexOf(a.accountId)).toBeLessThan(q.indexOf(b.accountId));
    const s = await staffClient(t, 'reviewer');
    await stepUp(t, s.c, s.staff);
    await s.c.post(`/api/admin/verifications/${a.accountId}/approve`);
    await new Promise((r) => setTimeout(r, 15));
    await s.c.post(`/api/admin/verifications/${b.accountId}/approve`);
    const history = (await walk(admin.c, '/api/admin/verifications?status=approved', 1)).map((r) => r.accountId);
    expect(history.indexOf(b.accountId)).toBeLessThan(history.indexOf(a.accountId));
    const found = await admin.c.get(`/api/admin/verifications?status=approved&q=${encodeURIComponent(a.email)}`);
    expect(found.body.data.map((r: { accountId: string }) => r.accountId)).toEqual([a.accountId]);
    expect(found.body.data[0].reviewedAt).toBeTruthy();
    expect((await admin.c.get('/api/admin/verifications?status=nope')).status).toBe(400);
  });

  it('payout accounts: queue by status and network, search, pagination', async () => {
    const { insertPayoutAccount } = await import('../src/modules/payout-accounts/accounts.js');
    const { ETH_WALLET, TRON_WALLET } = await import('./helpers.js');
    const ids: string[] = [];
    for (const [i, body] of [TRON_WALLET, ETH_WALLET, TRON_WALLET].entries()) {
      const u = await signedUp(t, { firstName: `Queue${i}` });
      const b = await insertPayoutAccount(t.app.ctx, { accountId: u.session.account.id, body, status: 'in_review' });
      ids.push(b.id);
    }
    const queue = (await walk(admin.c, '/api/admin/payout-accounts', 1)).map((r) => r.id as string);
    expect(ids.every((id) => queue.includes(id))).toBe(true);
    expect(queue.indexOf(ids[0]!)).toBeLessThan(queue.indexOf(ids[2]!)); // oldest first
    const eth = (await admin.c.get('/api/admin/payout-accounts?network=ethereum')).body.data;
    expect(eth.every((r: { network: string }) => r.network === 'ethereum')).toBe(true);
    expect(eth.map((r: { id: string }) => r.id)).toContain(ids[1]);
    const byName = await admin.c.get('/api/admin/payout-accounts?q=queue1');
    expect(byName.body.data.map((r: { id: string }) => r.id)).toEqual([ids[1]]);
    expect((await admin.c.get('/api/admin/payout-accounts?q=%25')).body.data).toEqual([]);
    expect((await admin.c.get('/api/admin/payout-accounts?status=approved&currency=GBP')).status).toBe(400);
  });
});

describe('audit trail', () => {
  it('is for admins only, filterable by type, family and merchant, with the parsed details', async () => {
    const s = await makeStaff(t, 'reviewer');
    const rc = await staffLogin(t, s);
    expect((await rc.c.get('/api/admin/audit')).status).toBe(403);

    const m = await pendingMerchant(t);
    const rev = await staffClient(t, 'reviewer');
    await stepUp(t, rev.c, rev.staff);
    await rev.c.post(`/api/admin/verifications/${m.accountId}/approve`);
    const exact = await admin.c.get('/api/admin/audit?type=admin.kyc.approved');
    const row = exact.body.data.find((r: { accountId: string }) => r.accountId === m.accountId);
    expect(row).toMatchObject({ type: 'admin.kyc.approved', meta: { via: 'review', staffId: rev.staff.id } });
    expect(row.ts).toMatch(/Z$/);
    const family = (await admin.c.get('/api/admin/audit?type=admin.&limit=100')).body.data as { type: string }[];
    expect(family.length).toBeGreaterThan(0);
    expect(family.every((r) => r.type.startsWith('admin.'))).toBe(true);
    expect(family.some((r) => r.type === 'admin.login.success')).toBe(true);
    const forMerchant = (await admin.c.get(`/api/admin/audit?accountId=${m.accountId}`)).body.data as { accountId: string }[];
    expect(forMerchant.length).toBeGreaterThan(0);
    expect(forMerchant.every((r) => r.accountId === m.accountId)).toBe(true);
    // the underscore of "admin.payout_account." is not a wildcard
    expect((await admin.c.get('/api/admin/audit?type=admin.kycxapproved')).body.data).toEqual([]);
    expect(JSON.stringify(exact.body)).not.toMatch(/prev_hash|"hash"/);
  });

  it('pages newest-first without repeats, and validates its query', async () => {
    const rows = await walk(admin.c, '/api/admin/audit', 7);
    const ids = rows.map((r) => r.id as number);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort((a, b) => b - a)).toEqual(ids);
    for (const bad of [
      'type=Admin.KYC',
      "type=a'b",
      'type=' + 'a'.repeat(61),
      'accountId=nope',
      'limit=101',
      'cursor=abc',
      `cursor=${Buffer.from('1; DROP').toString('base64url')}`,
      'x=1',
    ])
      expect((await admin.c.get(`/api/admin/audit?${bad}`)).status, bad).toBe(400);
  });
});

describe('team', () => {
  it('lists staff without secrets; only an admin sees it', async () => {
    const r = await admin.c.get('/api/admin/staff');
    expect(r.status).toBe(200);
    const me = r.body.data.find((x: { id: string }) => x.id === admin.staff.id);
    expect(Object.keys(me).sort()).toEqual([
      'createdAt',
      'disabledAt',
      'email',
      'id',
      'lastLoginAt',
      'name',
      'permissions',
      'role',
      'signInReset',
    ]);
    expect((await (await staffClient(t, 'reviewer')).c.get('/api/admin/staff')).status).toBe(403);
  });

  it('disabling needs a fresh code, signs the member out at once, blocks sign-in, is audited and reversible', async () => {
    const victim = await makeStaff(t, 'support');
    const v = await staffLogin(t, victim);
    const boss = await staffClient(t, 'admin');
    await t.db.run('UPDATE staff_sessions SET step_up_at = NULL WHERE staff_id = ?', boss.staff.id);
    expect((await boss.c.post(`/api/admin/staff/${victim.id}/disable`)).body.error.code).toBe('recent_auth_required');
    await stepUp(t, boss.c, boss.staff);
    const off = await boss.c.post(`/api/admin/staff/${victim.id}/disable`);
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.disabledAt).toBeTruthy();
    expect((await v.c.get('/api/admin/overview')).status).toBe(401);
    expect((await t.db.all('SELECT 1 FROM staff_sessions WHERE staff_id = ? AND revoked_at IS NULL', victim.id)).length).toBe(0);
    expect((await new Client(t.app).post('/api/admin/auth/login', { email: victim.email, password: victim.password })).status).toBe(401);
    const on = await boss.c.post(`/api/admin/staff/${victim.id}/enable`);
    expect(on.body.disabledAt).toBeNull();
    expect((await staffLogin(t, victim)).c.cookie).toBeTruthy();
    const trail = (await admin.c.get('/api/admin/audit?type=admin.staff.')).body.data as {
      type: string;
      meta: { staffId: string; targetStaffId: string };
    }[];
    expect(
      trail.some((r) => r.type === 'admin.staff.disabled' && r.meta.targetStaffId === victim.id && r.meta.staffId === boss.staff.id),
    ).toBe(true);
    expect(trail.some((r) => r.type === 'admin.staff.enabled')).toBe(true);
    // doing it again changes and records nothing
    const n = (await admin.c.get('/api/admin/audit?type=admin.staff.enabled&limit=100')).body.data.length;
    await boss.c.post(`/api/admin/staff/${victim.id}/enable`);
    expect((await admin.c.get('/api/admin/audit?type=admin.staff.enabled&limit=100')).body.data.length).toBe(n);
  });

  it('you cannot disable yourself, the last active admin, or somebody who does not exist', async () => {
    const solo = await makeApp();
    try {
      const a = await staffClient(solo, 'admin');
      await stepUp(solo, a.c, a.staff);
      expect((await a.c.post(`/api/admin/staff/${a.staff.id}/disable`)).status).toBe(409);
      const b = await makeStaff(solo, 'admin');
      const lone = await a.c.post(`/api/admin/staff/${b.id}/disable`); // a stays active, so b may go
      expect(lone.status).toBe(200);
      expect((await a.c.post(`/api/admin/staff/${b.id}/enable`)).status).toBe(200);
      expect((await a.c.post('/api/admin/staff/stf_AAAAAAAAAAAAAAAAAAAAAA/disable')).status).toBe(404);
      expect((await a.c.post('/api/admin/staff/nope/disable')).status).toBe(404);
    } finally {
      await solo.app.close();
    }
  });

  it('two admins disabling each other at the same moment never leave the console without an admin', async () => {
    const duel = await makeApp();
    try {
      const a = await staffClient(duel, 'admin');
      const b = await staffClient(duel, 'admin');
      await stepUp(duel, a.c, a.staff);
      await stepUp(duel, b.c, b.staff);
      const [x, y] = await Promise.all([
        a.c.post(`/api/admin/staff/${b.staff.id}/disable`),
        b.c.post(`/api/admin/staff/${a.staff.id}/disable`),
      ]);
      // the loser is refused (409: it was the last admin) or, if the winner's commit came first, already signed out (401)
      expect(Math.min(x.status, y.status)).toBe(200);
      expect([401, 409]).toContain(Math.max(x.status, y.status));
      const active = await duel.db.all("SELECT id FROM staff_users WHERE role = 'admin' AND disabled_at IS NULL");
      expect(active).toHaveLength(1);
    } finally {
      await duel.app.close();
    }
  });
});
