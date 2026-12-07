import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEGACY_SALE_ID_RE, PAYMENT_ID_RE, SALE_ID_ALPHABET, SALE_ID_RE, isSaleId } from '@cashew/shared';
import { newSaleId } from '../src/lib/ids.js';
import { sampleObject } from '../src/modules/webhooks/samples.js';
import { ApiClient, approvedUser, createApiKey, makeApp, type TestCtx } from './helpers.js';
import { livePayment, staffClient } from './admin-helpers.js';

/**
 * ADR-0046: the id of a sale is `cashew_id_` + 15 random letters and digits. The processor's own reference is stored and shown to staff only.
 */
let t: TestCtx;
let admin: Awaited<ReturnType<typeof staffClient>>;
beforeAll(async () => {
  t = await makeApp();
  admin = await staffClient(t, 'admin');
});
afterAll(async () => {
  await t.app.close();
});

async function merchant() {
  const u = await approvedUser(t);
  const secret = await createApiKey(u.c, 'test');
  return { ...u, api: new ApiClient(t.app, secret), accountId: u.session.account.id as string };
}

describe('the shape of a sale id', () => {
  it('is cashew_id_ + 15 letters and digits, new every time', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const id = newSaleId();
      expect(id).toMatch(SALE_ID_RE);
      expect(id).toHaveLength('cashew_id_'.length + 15);
      expect(isSaleId(id)).toBe(true);
      seen.add(id);
    }
    expect(seen.size).toBe(2000);
  });

  it('uses all 62 symbols about equally often (no bias towards the first ones)', () => {
    const counts = new Map<string, number>();
    const draws = 8000; // 120 000 symbols: about 1 935 of each
    for (let i = 0; i < draws; i++) for (const c of newSaleId().slice('cashew_id_'.length)) counts.set(c, (counts.get(c) ?? 0) + 1);
    expect([...counts.keys()].sort().join('')).toBe([...SALE_ID_ALPHABET].sort().join(''));
    const expected = (draws * 15) / SALE_ID_ALPHABET.length;
    for (const [c, n] of counts) expect(Math.abs(n - expected), c).toBeLessThan(expected * 0.2);
  });

  it('accepts the older pay_ id too, and nothing that only looks like one', () => {
    expect(PAYMENT_ID_RE.test('pay_8Zq2xT1mK9aB4cD6eF8gHj')).toBe(true);
    expect(LEGACY_SALE_ID_RE.test('pay_8Zq2xT1mK9aB4cD6eF8gHj')).toBe(true);
    for (const bad of [
      '',
      'cashew_id_',
      'cashew_id_short',
      `cashew_id_${'A'.repeat(14)}`,
      `cashew_id_${'A'.repeat(16)}`,
      `cashew_id_${'A'.repeat(14)}-`,
      `cashew_id_${'A'.repeat(14)}_`,
      `cashew_id_${'A'.repeat(14)}\n`,
      `CASHEW_ID_${'A'.repeat(15)}`,
      `cashew_id_${'A'.repeat(15)}/../x`,
      "cashew_id_' OR '1'='1",
      `pay_${'A'.repeat(21)}`,
      `pay_${'A'.repeat(23)}`,
      `xpay_${'A'.repeat(22)}`,
    ])
      expect(PAYMENT_ID_RE.test(bad), JSON.stringify(bad)).toBe(false);
    expect(isSaleId(42)).toBe(false);
    expect(isSaleId(null)).toBe(false);
  });

  it('test events carry a sale id of the same shape, marked sample', () => {
    const e = sampleObject(t.app.ctx, 'payment.succeeded') as { id: string; checkoutUrl: string };
    expect(e.id).toMatch(SALE_ID_RE);
    expect(e.id).toContain('sample');
    expect(e.checkoutUrl.endsWith(`/pay/${e.id}`)).toBe(true);
    const r = sampleObject(t.app.ctx, 'payment.refunded') as { paymentId: string };
    expect(r.paymentId).toMatch(SALE_ID_RE);
  });
});

describe('what the merchant gets', () => {
  it('a session, and the payment it becomes, have the new id; the link, the lookup and the list use it', async () => {
    const m = await merchant();
    const r = await m.api.post('/v1/payment-sessions', { amount: 10_000, currency: 'usd' });
    expect(r.status).toBe(201);
    const id = r.body.id as string;
    expect(id).toMatch(SALE_ID_RE);
    expect(r.body.checkoutUrl).toBe(`${r.body.checkoutUrl.split('/pay/')[0]}/pay/${id}`);
    expect((await m.api.get(`/v1/payment-sessions/${id}`)).body.id).toBe(id);
    expect((await m.api.get('/v1/payment-sessions')).body.data.map((s: { id: string }) => s.id)).toContain(id);
    expect((await new ApiClient(t.app, null).get(`/api/checkout/${id}`)).status).toBe(200); // the hosted page reads it
    // a payment made from the dashboard (test mode) gets one too
    const p = await m.c.post('/api/payments/test', { amount: 1_000, currency: 'USD', outcome: 'succeeded' });
    expect(p.status).toBe(201);
    expect(p.body.id).toMatch(SALE_ID_RE);
    expect((await m.c.get(`/api/payments/${p.body.id}`)).status).toBe(200);
    // a made-up id of the right shape is simply not found, and one of the wrong shape never reaches the database
    expect((await m.api.get(`/v1/payment-sessions/cashew_id_${'0'.repeat(15)}`)).status).toBe(404);
    expect((await m.api.get(`/v1/payment-sessions/cashew_id_${'0'.repeat(14)}`)).status).toBe(404);
  });

  it('a sale from before the change keeps its pay_ id and everything still finds it', async () => {
    const m = await merchant();
    const old = `pay_${'Ab1'.repeat(7)}Z`; // 22 characters
    await t.db.run(
      `INSERT INTO checkout_sessions (id, account_id, mode, amount, currency, provider, provider_ref, status, expires_at, created_at)
       VALUES (?, ?, 'test', 5000, 'USD', 'sandbox', 'sbx_old_1', 'open', ?, ?)`,
      old,
      m.accountId,
      new Date(Date.now() + 3_600_000).toISOString(),
      new Date().toISOString(),
    );
    const r = await m.api.get(`/v1/payment-sessions/${old}`);
    expect(r.status).toBe(200);
    expect(r.body.id).toBe(old);
    expect((await new ApiClient(t.app, null).get(`/api/checkout/${old}`)).status).toBe(200);
  });

  it('the processor’s reference of a sale appears nowhere in what a merchant receives', async () => {
    const m = await merchant();
    const secretRef = 'pi_3SecretProcessorRefAAAA1111';
    const pay = await livePayment(t, m.accountId, 5_000, { mode: 'test' });
    await t.db.run(
      `INSERT INTO checkout_sessions (id, account_id, mode, amount, currency, provider, provider_ref, status, expires_at, created_at)
       VALUES (?, ?, 'test', 5000, 'USD', 'stripe', ?, 'completed', ?, ?)`,
      pay.id,
      m.accountId,
      secretRef,
      new Date(Date.now() + 3_600_000).toISOString(),
      new Date().toISOString(),
    );
    const surfaces = [
      await m.c.get('/api/payments'),
      await m.c.get(`/api/payments/${pay.id}`),
      await m.c.get('/api/overview'),
      await m.api.get('/v1/payment-sessions'),
      await m.api.get(`/v1/payment-sessions/${pay.id}`),
      await new ApiClient(t.app, null).get(`/api/checkout/${pay.id}`),
    ];
    for (const r of surfaces) {
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body)).not.toContain(secretRef);
      expect(JSON.stringify(r.body)).not.toMatch(/provider_?ref/i);
    }
    // nor in the events sent to the merchant's server
    const events = await t.db.all<{ payload: string }>(`SELECT payload FROM webhook_events WHERE account_id = ?`, m.accountId);
    expect(events.map((e) => e.payload).join('\n')).not.toContain(secretRef);
  });
});

describe('what staff get', () => {
  it('the admin list shows the processor and its reference, and finds the sale by it (any case)', async () => {
    const m = await merchant();
    const pay = await livePayment(t, m.accountId, 7_700);
    const ref = 'pi_3StaffCanSeeThisRef2222';
    await t.db.run(
      `INSERT INTO checkout_sessions (id, account_id, mode, amount, currency, provider, provider_ref, status, expires_at, created_at)
       VALUES (?, ?, 'live', 7700, 'USD', 'stripe', ?, 'completed', ?, ?)`,
      pay.id,
      m.accountId,
      ref,
      new Date(Date.now() + 3_600_000).toISOString(),
      new Date().toISOString(),
    );
    const list = await admin.c.get(`/api/admin/payments?mode=live&accountId=${m.accountId}`);
    expect(list.status).toBe(200);
    expect(list.body.data[0]).toMatchObject({ id: pay.id, provider: 'stripe', providerRef: ref });
    for (const q of [ref, ref.toLowerCase(), ref.toUpperCase()]) {
      const found = await admin.c.get(`/api/admin/payments?mode=live&q=${encodeURIComponent(q)}`);
      expect(found.status).toBe(200);
      expect(found.body.data.map((p: { id: string }) => p.id)).toEqual([pay.id]);
    }
    // a payment with no processor row says so instead of failing
    const bare = await livePayment(t, m.accountId, 1_100);
    const row = (await admin.c.get(`/api/admin/payments?mode=live&q=${bare.id}`)).body.data[0];
    expect(row).toMatchObject({ id: bare.id, provider: null, providerRef: null });
  });

  it('a Pix sale shows the partner’s code of the charge that holds the money, not that of an expired one', async () => {
    const m = await merchant();
    const pay = await livePayment(t, m.accountId, 15_000, { currency: 'BRL', method: 'pix' });
    const nowIso = new Date().toISOString();
    const later = new Date(Date.now() + 1000).toISOString();
    const charge = (id: string, status: string, ref: string, at: string) =>
      t.db.run(
        `INSERT INTO pix_charges (id, session_id, account_id, mode, provider, provider_ref, status, amount, document_hash, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, 'live', 'pix', ?, ?, 15000, 'h', ?, ?, ?)`,
        id,
        pay.id,
        m.accountId,
        ref,
        status,
        later,
        at,
        at,
      );
    await t.db.run(
      `INSERT INTO checkout_sessions (id, account_id, mode, amount, currency, provider, provider_ref, status, expires_at, created_at)
       VALUES (?, ?, 'live', 15000, 'BRL', 'pix', NULL, 'completed', ?, ?)`,
      pay.id,
      m.accountId,
      later,
      nowIso,
    );
    await charge('pxc_paidchargepaidchargeAA', 'paid', 'vpa501vo24', nowIso);
    await charge('pxc_expiredexpiredexpiredA', 'expired', 'zzz999zz99', later); // newer, but it holds no money
    const row = (await admin.c.get(`/api/admin/payments?mode=live&q=VPA501VO24`)).body.data[0];
    expect(row).toMatchObject({ id: pay.id, provider: 'pix', providerRef: 'vpa501vo24' });
  });
});

describe('Pix codes that are not payments, for staff', () => {
  /** A session with one Pix charge in the given state, the way the checkout leaves them. */
  async function charge(accountId: string, status: 'pending' | 'expired' | 'paid', ref: string, at: Date, mode: 'live' | 'test' = 'live') {
    const id = newSaleId();
    const iso = at.toISOString();
    await t.db.run(
      `INSERT INTO checkout_sessions (id, account_id, mode, amount, currency, provider, provider_ref, status, expires_at, created_at, customer_email)
       VALUES (?, ?, ?, 1000, 'BRL', 'pix', NULL, 'open', ?, ?, 'maria@example.com')`,
      id,
      accountId,
      mode,
      new Date(at.getTime() + 86_400_000).toISOString(),
      iso,
    );
    await t.db.run(
      `INSERT INTO pix_charges (id, session_id, account_id, mode, provider, provider_ref, status, amount, document_hash, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'pix', ?, ?, 1000, 'h', ?, ?, ?)`,
      `pxc_${id.slice(-15)}AAAAAAA`,
      id,
      accountId,
      mode,
      ref,
      status,
      new Date(at.getTime() + 86_400_000).toISOString(),
      iso,
      iso,
    );
    return id;
  }

  it('lists the waiting and expired codes (never a paid one) with the merchant and the partner’s code; finds them by that code', async () => {
    const m = await merchant();
    const t0 = Date.now();
    const waiting = await charge(m.accountId, 'pending', 'wait000001', new Date(t0));
    const expired = await charge(m.accountId, 'expired', 'VPA501VO24', new Date(t0 - 60_000));
    const paid = await charge(m.accountId, 'paid', 'paid000001', new Date(t0 - 120_000));
    const test = await charge(m.accountId, 'pending', 'test000001', new Date(t0), 'test');

    const live = await admin.c.get(`/api/admin/pix-charges?mode=live&accountId=${m.accountId}`);
    expect(live.status, JSON.stringify(live.body)).toBe(200);
    expect(live.body.data.map((c: { id: string }) => c.id)).toEqual([waiting, expired]);
    expect(live.body.data[0]).toMatchObject({
      pixStatus: 'pending',
      amount: 1000,
      currency: 'BRL',
      provider: 'pix',
      providerRef: 'wait000001',
      accountId: m.accountId,
      customerEmail: 'maria@example.com',
    });
    expect(live.body.data[0].merchantEmail).toBe(m.email);
    expect(live.body.data.map((c: { id: string }) => c.id)).not.toContain(paid);
    expect(
      (await admin.c.get(`/api/admin/pix-charges?mode=test&accountId=${m.accountId}`)).body.data.map((c: { id: string }) => c.id),
    ).toEqual([test]);

    // the partner's own code finds it, in any case; so does the sale id
    for (const q of ['vpa501vo24', 'VPA501VO24']) {
      const r = await admin.c.get(`/api/admin/pix-charges?mode=live&q=${q}`);
      expect(
        r.body.data.map((c: { id: string }) => c.id),
        q,
      ).toEqual([expired]);
    }
    expect((await admin.c.get(`/api/admin/pix-charges?mode=live&q=${waiting}`)).body.data.map((c: { id: string }) => c.id)).toEqual([
      waiting,
    ]);
  });

  it('pages in order, refuses a malformed account id and unknown parameters, and needs the payments permission', async () => {
    const m = await merchant();
    const t0 = Date.now() + 1_000_000;
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push(await charge(m.accountId, 'pending', `page00000${i}`, new Date(t0 - i * 1000)));
    const first = await admin.c.get(`/api/admin/pix-charges?accountId=${m.accountId}&limit=2`);
    expect(first.body.data.map((c: { id: string }) => c.id)).toEqual(ids.slice(0, 2));
    expect(first.body.nextCursor).toBeTruthy();
    const second = await admin.c.get(
      `/api/admin/pix-charges?accountId=${m.accountId}&limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`,
    );
    expect(second.body.data.map((c: { id: string }) => c.id)).toEqual(ids.slice(2));
    expect(second.body.nextCursor).toBeNull();
    expect((await admin.c.get('/api/admin/pix-charges?accountId=not-an-account')).status).toBe(400);
    expect((await admin.c.get('/api/admin/pix-charges?surprise=1')).status).toBe(400);
    expect((await new ApiClient(t.app, null).get('/api/admin/pix-charges')).status).toBe(401);
    expect((await m.c.get('/api/admin/pix-charges')).status).toBeGreaterThanOrEqual(401); // a merchant's session is not staff
  });
});
