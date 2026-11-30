import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUPPORTED_PAYMENT_METHODS } from '@cashew/shared';
import { calcFee, methodsFor } from '../src/modules/payments/payments.js';
import { payoutStatusAt } from '../src/modules/payments/payouts.js';
import {
  Client,
  TRON_WALLET,
  addApprovedWallet,
  addLedger,
  approvedUser,
  makeApp,
  payoutReadyUser,
  reauth,
  setEurRate,
  signedUp,
  type TestCtx,
  tamper,
  withdraw,
} from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const pay = (c: Client, amount = 10_000, currency = 'USD', extra: Record<string, unknown> = {}) =>
  c.post('/api/payments/test', { amount, currency, outcome: 'succeeded', ...extra });
/** Pretend the settlement window has passed so test funds become available. */
const settle = (accountId: string) =>
  tamper(t, 'UPDATE ledger_entries SET available_on = ? WHERE account_id = ?', new Date(Date.now() - 1000).toISOString(), accountId);
const balance = async (c: Client, currency: string, mode = 'test') =>
  (await c.get(`/api/balances?mode=${mode}`)).body.balances.find((b: { currency: string }) => b.currency === currency) as {
    available: number;
    pending: number;
  };

describe('fees', () => {
  it('USD 2.9% + 30¢ and EUR 1.5% + 25¢, integer math, half up', () => {
    expect(calcFee(10_000, 'USD')).toBe(320);
    expect(calcFee(10_000, 'EUR')).toBe(175);
    expect(calcFee(100, 'EUR')).toBe(27); // 1.5 → 2
    expect(calcFee(50, 'USD')).toBe(31); // 1.45 → 1
    expect(calcFee(1_050, 'EUR')).toBe(41); // 15.75 → 16
    expect(calcFee(99_999_999, 'USD')).toBe(Math.round(99_999_999 * 0.029) + 30);
    for (const a of [50, 51, 999, 123_456]) expect(Number.isInteger(calcFee(a, 'USD'))).toBe(true);
  });
});

describe('test payments', () => {
  it('card payments carry a network (visa | mastercard); other methods have none', async () => {
    const u = await signedUp(t);
    const seen = new Set<string | null>();
    for (let i = 0; i < 60; i++) {
      const r = (await pay(u.c, 1_000 + i, i % 2 ? 'EUR' : 'USD')).body;
      if (r.method === 'card') {
        expect(['visa', 'mastercard']).toContain(r.cardBrand);
        seen.add(r.cardBrand);
      } else expect(r.cardBrand).toBeNull();
    }
    expect(seen.size).toBe(2); // both networks appear across 60 random payments
  });

  it('creates a succeeded payment with fee, net and two ledger entries', async () => {
    const { c, session } = await signedUp(t);
    const r = await pay(c, 10_000, 'USD', { description: 'Order 1' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      mode: 'test',
      amount: 10_000,
      currency: 'USD',
      fee: 320,
      net: 9_680,
      status: 'succeeded',
      description: 'Order 1',
      failureCode: null,
    });
    const rows = await t.db.all<{ amount: number; type: string; available_on: string; created_at: string }>(
      'SELECT amount, type, available_on, created_at FROM ledger_entries WHERE ref_id = ? ORDER BY id',
      r.body.id,
    );
    expect(rows.map((x) => [x.type, Number(x.amount)])).toEqual([
      ['payment', 10_000],
      ['fee', -320],
    ]);
    const days = (Date.parse(rows[0]!.available_on) - Date.parse(rows[0]!.created_at)) / 86_400_000;
    expect(days * 1440).toBeCloseTo(2, 1); // sandbox funds settle after 2 minutes (live: 2 days)
    expect(session.account.id).toBeTruthy();
  });

  it('failed payments move no money; methods respect the currency', async () => {
    const { c } = await signedUp(t);
    const f = await pay(c, 5_000, 'USD', { outcome: 'failed' });
    expect(f.body).toMatchObject({ status: 'failed', fee: 0, net: 0 });
    expect(f.body.failureCode).toMatch(/^(card_declined|insufficient_funds|expired_card)$/);
    expect(await t.db.all('SELECT 1 FROM ledger_entries WHERE ref_id = ?', f.body.id)).toHaveLength(0);
    // Only what Cash.ew processes today (card, Apple Pay, Google Pay), in both currencies.
    for (const currency of ['USD', 'EUR'] as const) {
      const seen = new Set<string>();
      for (let i = 0; i < 40; i++) seen.add((await pay(c, 1_000, currency, { outcome: 'random' })).body.method);
      expect([...seen].every((m) => SUPPORTED_PAYMENT_METHODS.includes(m as (typeof SUPPORTED_PAYMENT_METHODS)[number]))).toBe(true);
      expect(methodsFor(currency)).toEqual([...SUPPORTED_PAYMENT_METHODS]);
    }
  });

  it('validates the body and rejects unknown fields (mass assignment)', async () => {
    const { c } = await signedUp(t);
    for (const body of [
      { amount: 10_000, currency: 'USD', mode: 'live' },
      { amount: 10_000, currency: 'USD', fee: 0 },
      { amount: 10_000, currency: 'USD', status: 'succeeded', accountId: 'x' },
      { amount: 10, currency: 'USD' },
      { amount: 12.5, currency: 'USD' },
      { amount: 1_000, currency: 'GBP' },
      { amount: -5_000, currency: 'USD' },
    ])
      expect((await c.post('/api/payments/test', body)).status, JSON.stringify(body)).toBe(400);
  });
});

describe('listing, pagination and isolation', () => {
  it('paginates with an opaque keyset cursor: no duplicates, no gaps, newest first, filters apply', async () => {
    const { c } = await signedUp(t);
    const ids: string[] = [];
    for (let i = 0; i < 7; i++)
      ids.push((await pay(c, 1_000 + i * 100, i % 2 ? 'EUR' : 'USD', { outcome: i === 3 ? 'failed' : 'succeeded' })).body.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const r = await c.get(`/api/payments?limit=3${cursor ? `&cursor=${cursor}` : ''}`);
      expect(r.status).toBe(200);
      seen.push(...r.body.data.map((p: { id: string }) => p.id));
      cursor = r.body.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(7);
    expect([...seen].sort()).toEqual([...ids].sort());
    expect((await c.get('/api/payments?status=failed')).body.data).toHaveLength(1);
    expect((await c.get('/api/payments?currency=EUR')).body.data).toHaveLength(3);
    expect((await c.get('/api/payments?limit=1000')).status).toBe(400);
    for (const bad of [
      'garbage',
      Buffer.from('["x","y"]').toString('base64url'),
      Buffer.from(`["2026-01-01T00:00:00.000Z","a' OR 1=1--"]`).toString('base64url'),
    ]) {
      expect((await c.get(`/api/payments?cursor=${bad}`)).status, bad).toBe(400);
    }
  });

  it('other accounts never see or touch my payments (404, not 403)', async () => {
    const a = await signedUp(t),
      b = await signedUp(t);
    const id = (await pay(a.c)).body.id as string;
    expect((await b.c.get(`/api/payments/${id}`)).status).toBe(404);
    expect((await b.c.post(`/api/payments/${id}/refund`)).status).toBe(404);
    expect((await b.c.get('/api/payments')).body.data).toEqual([]);
    expect((await a.c.get(`/api/payments/${id}`)).status).toBe(200);
    expect((await a.c.get('/api/payments/%27%20OR%201%3D1--')).status).toBe(404);
    expect((await a.c.get(`/api/payments/${id}`)).body.status).toBe('succeeded'); // b's refund attempt changed nothing
  });
});

describe('ledger, balances, refunds', () => {
  it('pending vs available is derived from the ledger; refunds do not return the fee', async () => {
    const { c, session } = await signedUp(t);
    const acct = session.account.id as string;
    const p = (await pay(c, 10_000)).body;
    expect(await balance(c, 'USD')).toEqual({ currency: 'USD', available: 0, pending: 9_680 });
    expect(await balance(c, 'EUR')).toEqual({ currency: 'EUR', available: 0, pending: 0 });
    expect((await c.get('/api/balances')).body.settlementDays).toBe(2);
    await settle(acct);
    expect(await balance(c, 'USD')).toMatchObject({ available: 9_680, pending: 0 });

    const refunded = await c.post(`/api/payments/${p.id}/refund`);
    expect(refunded.status).toBe(200);
    expect(refunded.body).toMatchObject({ status: 'refunded', net: 0 });
    expect(await balance(c, 'USD')).toMatchObject({ available: -320, pending: 0 }); // −10 000 refund, fee (320) is kept
    expect(
      (await t.db.one<{ amount: number; type: string }>(
        "SELECT amount, type FROM ledger_entries WHERE ref_id = ? AND type = 'refund'",
        p.id,
      ))!.amount,
    ).toBe(-10_000);
    expect((await c.post(`/api/payments/${p.id}/refund`)).status).toBe(409); // not refundable twice
    const failed = (await pay(c, 2_000, 'USD', { outcome: 'failed' })).body;
    expect((await c.post(`/api/payments/${failed.id}/refund`)).status).toBe(409);
    // the sum of all entries is the single source of truth
    expect(
      (await t.db.one<{ s: number }>("SELECT SUM(amount) AS s FROM ledger_entries WHERE account_id = ? AND currency = 'USD'", acct))!.s,
    ).toBe(-320);
  });

  it('balances/overview use separate data per mode and per currency', async () => {
    const { c, session } = await signedUp(t);
    await pay(c, 10_000, 'USD');
    await pay(c, 10_000, 'EUR');
    await settle(session.account.id);
    expect(await balance(c, 'USD')).toMatchObject({ available: 9_680 });
    expect(await balance(c, 'EUR')).toMatchObject({ available: 9_825 });
  });
});

describe('overview', () => {
  it('returns every currency, a zero-filled daily series and the 8 most recent payments', async () => {
    const { c } = await signedUp(t);
    for (let i = 0; i < 10; i++) await pay(c, 10_000 + i, 'USD');
    await pay(c, 5_000, 'USD', { outcome: 'failed' });
    const o = (await c.get('/api/overview?days=7')).body;
    expect(o).toMatchObject({ mode: 'test', days: 7 });
    expect(o.currencies.map((x: { currency: string }) => x.currency)).toEqual(['USD', 'EUR', 'BRL']);
    const usd = o.currencies[0],
      eur = o.currencies[1];
    expect(usd.series).toHaveLength(7);
    expect(usd.series.at(-1).date).toBe(new Date().toISOString().slice(0, 10));
    expect(usd).toMatchObject({ succeededCount: 10, failedCount: 1, previousGross: 0 });
    const gross = Array.from({ length: 10 }, (_, i) => 10_000 + i).reduce((a, b) => a + b, 0);
    expect(usd.gross).toBe(gross);
    expect(usd.fees + usd.net).toBe(usd.gross);
    expect(usd.series.reduce((a: number, s: { gross: number }) => a + s.gross, 0)).toBe(gross);
    expect(usd.successRate).toBeCloseTo(10 / 11, 3);
    expect(eur).toMatchObject({ gross: 0, succeededCount: 0, successRate: 0 });
    expect(eur.series).toHaveLength(7);
    expect(o.currencies[2]).toMatchObject({ currency: 'BRL', gross: 0, succeededCount: 0, failedCount: 0 }); // there for everyone; the dashboard shows it only to accounts that use it
    expect(o.recent).toHaveLength(8);
    expect((await c.get('/api/overview?days=90')).body.currencies[0].series).toHaveLength(90);
    expect((await c.get('/api/overview?days=13')).status).toBe(400);
  });

  it('aligns the previous period by day index', async () => {
    const { c, session } = await signedUp(t);
    const id = (await pay(c, 20_000, 'USD')).body.id as string;
    await t.admin.run('UPDATE payments SET created_at = ? WHERE id = ?', new Date(Date.now() - 8 * 86_400_000).toISOString(), id); // inside the previous 7-day window
    const o = (await c.get('/api/overview?days=7')).body.currencies[0];
    expect(o.gross).toBe(0);
    expect(o.previousGross).toBe(20_000);
    expect(o.series.reduce((a: number, s: { previousGross: number }) => a + s.previousGross, 0)).toBe(20_000);
    expect(session.account.id).toBeTruthy();
  });
});

describe('overview: refunded and methods', () => {
  it('reports refunded totals and a per-method breakdown, and has no notion of a pending payment', async () => {
    const { c } = await signedUp(t);
    const ids: string[] = [];
    for (const amt of [10_000, 20_000, 30_000, 40_000, 5_000]) ids.push((await pay(c, amt, 'USD')).body.id as string);
    await pay(c, 7_000, 'USD', { outcome: 'failed' });
    await pay(c, 9_000, 'EUR');
    await t.db.run("UPDATE payments SET method = 'card'"); // methods are random on creation; pin them
    await t.db.run("UPDATE payments SET method = 'apple_pay' WHERE id IN (?, ?)", ids[0]!, ids[1]!);
    expect((await c.post(`/api/payments/${ids[3]}/refund`)).status).toBe(200);
    await t.db.run("UPDATE payments SET method = 'ideal' WHERE currency = 'EUR'");

    const o = (await c.get('/api/overview?days=7')).body;
    const usd = o.currencies[0],
      eur = o.currencies[1];
    expect(usd).not.toHaveProperty('pending');
    expect(usd).not.toHaveProperty('pendingSeries');
    expect(usd.refunded).toEqual({ count: 1, amount: 40_000 });
    expect(usd.gross).toBe(10_000 + 20_000 + 30_000 + 5_000); // refunded and failed stay out of gross
    expect(usd.succeededCount + usd.failedCount + usd.refunded.count).toBe(6);
    const byMethod = Object.fromEntries(usd.methods.map((m: { method: string }) => [m.method, m]));
    expect(usd.methods[0].method).toBe('card'); // sorted by total desc: card has 4 payments, apple_pay 2
    // approved = succeeded OR refunded: the refunded payment WAS approved, so it does not lower the rate (2 succeeded + 1 refunded of 4)
    expect(byMethod.card).toMatchObject({ method: 'card', total: 4, approved: 3, successRate: 0.75, amount: 35_000 });
    expect(byMethod.card.series).toHaveLength(7);
    expect(byMethod.card.series.at(-1)).toBe(3);
    expect(byMethod.apple_pay).toMatchObject({ method: 'apple_pay', total: 2, approved: 2, successRate: 1, amount: 30_000 });
    expect(eur).not.toHaveProperty('pending');
    expect(eur.methods).toMatchObject([{ method: 'ideal', total: 1, approved: 1, successRate: 1, amount: 9_000 }]);
  });

  it('is empty-safe and scoped to the window and mode', async () => {
    const { c } = await signedUp(t);
    const empty = (await c.get('/api/overview?days=30')).body.currencies[0];
    expect(empty).toMatchObject({ refunded: { count: 0, amount: 0 }, methods: [], cardBrands: [] });
    expect(empty.series).toHaveLength(30);
    const id = (await pay(c, 12_000, 'USD')).body.id as string;
    await t.admin.run(
      "UPDATE payments SET method = 'card', created_at = ? WHERE id = ?",
      new Date(Date.now() - 20 * 86_400_000).toISOString(),
      id,
    );
    expect((await c.get('/api/overview?days=7')).body.currencies[0].methods).toEqual([]);
    const m30 = (await c.get('/api/overview?days=30')).body.currencies[0].methods;
    expect(m30).toMatchObject([{ method: 'card', total: 1, approved: 1, successRate: 1, amount: 12_000 }]);
    expect(m30[0].series).toHaveLength(30);
    expect(m30[0].series.reduce((a: number, n: number) => a + n, 0)).toBe(1);
  });
});

describe('overview: card networks', () => {
  type BrandRow = { brand: string; total: number; approved: number; amount: number; series: number[] };
  const brandOf = (body: { currencies: Array<{ cardBrands: BrandRow[] }> }) =>
    Object.fromEntries(body.currencies[0]!.cardBrands.map((b) => [b.brand, b]));

  it('splits card payments per network with an approval rate per network (refunds never lower it)', async () => {
    const { c } = await signedUp(t);
    const ok = async (amount: number) => (await pay(c, amount, 'USD')).body.id as string;
    const visa = [await ok(10_000), await ok(20_000), await ok(30_000)];
    const visaFailed = (await pay(c, 4_000, 'USD', { outcome: 'failed' })).body.id as string;
    const mc = [await ok(50_000), await ok(60_000)];
    const mcFailed = [
      (await pay(c, 1_000, 'USD', { outcome: 'failed' })).body.id as string,
      (await pay(c, 2_000, 'USD', { outcome: 'failed' })).body.id as string,
    ];
    const unknown = await ok(7_000);
    const wallet = await ok(8_000);
    await t.db.run("UPDATE payments SET method = 'card', card_brand = NULL"); // methods/brands are random on creation; pin them
    await t.db.run("UPDATE payments SET card_brand = 'visa' WHERE id IN (?,?,?,?)", ...visa, visaFailed);
    await t.db.run("UPDATE payments SET card_brand = 'mastercard' WHERE id IN (?,?,?,?)", ...mc, ...mcFailed);
    await t.db.run("UPDATE payments SET method = 'apple_pay', card_brand = 'visa' WHERE id = ?", wallet); // a wallet is not a card payment
    expect((await c.post(`/api/payments/${visa[1]}/refund`)).status).toBe(200);
    expect(unknown).toBeTruthy();

    const o = (await c.get('/api/overview?days=7')).body;
    const b = brandOf(o);
    expect(o.currencies[0].cardBrands.map((x: { brand: string }) => x.brand)).toEqual(['mastercard', 'visa']); // most used first; a 4-4 tie falls back to alphabetical order
    expect(b.visa).toMatchObject({ brand: 'visa', total: 4, approved: 3, successRate: 0.75, amount: 40_000 }); // 10k + 30k succeeded, 20k refunded (out of amount, still approved)
    expect(b.mastercard).toMatchObject({ brand: 'mastercard', total: 4, approved: 2, successRate: 0.5, amount: 110_000 });
    expect(b.visa!.series).toHaveLength(7);
    expect(b.visa!.series.reduce((a: number, n: number) => a + n, 0)).toBe(3);
    // the card payment without a known network and the wallet payment are not in any network slice
    expect(o.currencies[0].cardBrands.reduce((a: number, x: { total: number }) => a + x.total, 0)).toBe(8);
    // the method-level card row still counts the unknown-network card payment (8 + 1 = 9 card payments)
    expect(o.currencies[0].methods.find((m: { method: string }) => m.method === 'card')).toMatchObject({ total: 9 });
  });

  it('is empty-safe, scoped to the account, the mode and the window', async () => {
    const a = await signedUp(t);
    const other = await signedUp(t);
    expect((await a.c.get('/api/overview?days=30')).body.currencies[0].cardBrands).toEqual([]);
    const mine = (await pay(a.c, 11_000, 'USD')).body.id as string;
    const theirs = (await pay(other.c, 99_000, 'USD')).body.id as string;
    const old = (await pay(a.c, 5_000, 'USD')).body.id as string;
    await t.db.run("UPDATE payments SET method = 'card', card_brand = 'visa' WHERE id IN (?,?,?)", mine, theirs, old);
    await t.admin.run('UPDATE payments SET created_at = ? WHERE id = ?', new Date(Date.now() - 20 * 86_400_000).toISOString(), old);
    const seven = brandOf((await a.c.get('/api/overview?days=7')).body);
    expect(seven.visa).toMatchObject({ total: 1, approved: 1, amount: 11_000 }); // not the other account's 99k, not the 20-day-old payment
    const thirty = brandOf((await a.c.get('/api/overview?days=30')).body);
    expect(thirty.visa).toMatchObject({ total: 2, approved: 2, amount: 16_000 });
    expect((await a.c.get('/api/overview?days=30&mode=live')).status).toBe(403); // live data is gated for an unverified account
  });

  it('never exposes anything but counts and amounts per network (no ids, e-mails or processor fields)', async () => {
    const { c } = await signedUp(t);
    const id = (await pay(c, 3_000, 'USD')).body.id as string;
    await t.db.run("UPDATE payments SET method = 'card', card_brand = 'mastercard' WHERE id = ?", id);
    const row = (await c.get('/api/overview?days=7')).body.currencies[0].cardBrands[0];
    expect(Object.keys(row).sort()).toEqual(['amount', 'approved', 'brand', 'series', 'successRate', 'total']);
  });
});

describe('live mode gate', () => {
  it('is blocked until KYC is approved (403 live_mode_unavailable)', async () => {
    const { c } = await signedUp(t);
    for (const url of ['/api/payments?mode=live', '/api/overview?mode=live', '/api/balances?mode=live', '/api/payouts?mode=live']) {
      const r = await c.get(url);
      expect(r.status, url).toBe(403);
      expect(r.body.error.code, url).toBe('live_mode_unavailable');
    }
    const r = await c.post('/api/payouts', { mode: 'live', currency: 'USD', amount: 1_000 });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('live_mode_unavailable');
    expect((await c.get('/api/payments')).status).toBe(200); // test mode stays open
  });

  it('shows empty live data after approval, and keeps test and live ledgers apart', async () => {
    const u = await approvedUser(t);
    expect((await u.c.get('/api/payments?mode=live')).body).toEqual({ data: [], nextCursor: null });
    await pay(u.c);
    expect((await u.c.get('/api/payments?mode=live')).body.data).toEqual([]);
    expect(
      (await u.c.get('/api/balances?mode=live')).body.balances.map((b: { available: number; pending: number }) => b.available + b.pending),
    ).toEqual([0, 0, 0]); // USD, EUR, BRL
  });
});

describe('payouts (withdrawals in USDT)', () => {
  const WALLET_LABEL = 'Tron (TRC20) · TR7NHq…Lj6t';

  it('test withdrawal: debits the ledger, takes the flat fee, uses the simulated destination and progresses with time', async () => {
    const { c, session } = await signedUp(t);
    await pay(c, 100_000);
    await settle(session.account.id);
    const r = await c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 50_000 });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      mode: 'test',
      currency: 'USD',
      amount: 50_000,
      status: 'pending',
      destination: 'Test wallet (simulated)',
      network: null,
      fee: 500, // US$5.00 flat
      usdtAmount: 49_500, // the fee is DEDUCTED from what is withdrawn
      exchangeRate: null,
      txHash: null,
      failureReason: null,
    });
    expect(r.body.arrivalDate).toBeUndefined(); // a withdrawal arrives when it is sent, there is no promised date
    expect(await balance(c, 'USD')).toMatchObject({ available: 97_070 - 50_000 }); // the WHOLE amount leaves the balance, fee included
    expect((await c.get('/api/payouts')).body.data[0].status).toBe('pending');
    const age = (sec: number) =>
      t.admin.run('UPDATE payouts SET created_at = ? WHERE id = ?', new Date(Date.now() - sec * 1000).toISOString(), r.body.id);
    await age(30);
    expect((await c.get('/api/payouts')).body.data[0].status).toBe('in_transit');
    expect((await t.db.one<{ status: string }>('SELECT status FROM payouts WHERE id = ?', r.body.id))!.status).toBe('in_transit'); // persisted on read
    await age(100);
    const paid = (await c.get('/api/payouts')).body.data[0];
    expect(paid.status).toBe('paid');
    expect(paid.txHash).toMatch(/^[0-9a-f]{64}$/); // a simulated hash: the sandbox moves no money
    expect(await t.db.one("SELECT 1 FROM audit_log WHERE type = 'payout.created'")).toBeTruthy();
  });

  it('status of a test payout follows the clock; a LIVE payout is exactly what is stored (no time makes it paid)', () => {
    const base = {
      created_at: new Date(0).toISOString(),
      arrival_date: new Date(2 * 86_400_000).toISOString(),
      status: 'pending' as const,
    };
    const test = (ms: number) => payoutStatusAt({ ...base, mode: 'test' }, ms);
    expect([test(5_000), test(25_000), test(95_000)]).toEqual(['pending', 'in_transit', 'paid']);
    const live = (status: 'pending' | 'in_transit' | 'paid' | 'failed' | 'canceled', ms: number) =>
      payoutStatusAt({ ...base, mode: 'live', status }, ms);
    expect([live('pending', 3_600_000), live('pending', 400 * 86_400_000), live('in_transit', 400 * 86_400_000)]).toEqual([
      'pending',
      'pending',
      'in_transit',
    ]);
    expect([live('paid', 0), live('failed', 0), live('canceled', 0)]).toEqual(['paid', 'failed', 'canceled']);
    expect(payoutStatusAt({ ...base, mode: 'test', status: 'canceled' }, 1e12)).toBe('canceled'); // a finished one never moves
  });

  it('refuses to overdraw (409 insufficient_funds) and ignores pending funds', async () => {
    const { c, session } = await signedUp(t);
    await pay(c, 100_000); // captured but not settled yet
    const r1 = await c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 });
    expect(r1.status).toBe(409);
    expect(r1.body.error.code).toBe('insufficient_funds');
    await settle(session.account.id);
    await setEurRate(t);
    expect((await c.post('/api/payouts', { mode: 'test', currency: 'EUR', amount: 10_000 })).body.error.code).toBe('insufficient_funds'); // wrong currency
    expect((await c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 97_071 })).status).toBe(409);
    expect((await c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 97_070 })).status).toBe(201);
    expect((await balance(c, 'USD')).available).toBe(0);
  });

  it('double-spend race: two withdrawals that together exceed the balance → exactly one succeeds', async () => {
    const { c, session } = await signedUp(t);
    await pay(c, 100_000);
    await settle(session.account.id); // available 97 070
    const results = await Promise.all(
      Array.from({ length: 2 }, () => c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 60_000 })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('insufficient_funds');
    expect((await balance(c, 'USD')).available).toBe(37_070);
    expect(await t.db.all('SELECT 1 FROM payouts WHERE account_id = ?', session.account.id)).toHaveLength(1);
    const many = await Promise.all(
      Array.from({ length: 8 }, () => c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 })),
    );
    expect(many.filter((r) => r.status === 201)).toHaveLength(3);
    expect((await balance(c, 'USD')).available).toBe(7_070);
  });

  it('live withdrawals need identity, e-mail, MFA, a fresh password confirmation, an approved wallet and a fresh authenticator code', async () => {
    const u = await payoutReadyUser(t, { mfa: false });
    const acct = u.accountId;
    await addLedger(t, acct, 'live', 'USD', 500_000);
    const wallet = await addApprovedWallet(t, acct, TRON_WALLET);
    const live = { mode: 'live', currency: 'USD', amount: 10_000, payoutAccountId: wallet.id };

    await reauth(u.c);
    const noMfa = await u.c.post('/api/payouts', live);
    expect(noMfa.status).toBe(403);
    expect(noMfa.body.error.code).toBe('forbidden');
    expect(noMfa.body.error.message).toMatch(/two-factor/i);
    expect(noMfa.body.error.message).toMatch(/Settings/);
    const { enableMfa } = await import('./helpers.js');
    const secret = await enableMfa(u.c, u.password);
    const ready = { ...u, secret };

    await t.db.run('UPDATE sessions SET reauth_at = ?', new Date(Date.now() - 11 * 60_000).toISOString());
    expect((await u.c.post('/api/payouts', live)).body.error.code).toBe('recent_auth_required');
    await reauth(u.c);
    const noCode = await u.c.post('/api/payouts', live);
    expect([noCode.status, noCode.body.error.code]).toEqual([400, 'validation_error']);

    await setEurRate(t);
    expect((await withdraw(t, ready, { ...live, currency: 'EUR' })).body.error.code).toBe('insufficient_funds'); // has a wallet, but no EUR funds

    const ok = await withdraw(t, ready, live);
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({
      mode: 'live',
      destination: WALLET_LABEL,
      network: 'tron',
      status: 'pending',
      fee: 500,
      usdtAmount: 9_500,
    });
    expect(ok.body.arrivalDate).toBeUndefined();
    expect((await u.c.get('/api/payouts?mode=live')).body.data).toHaveLength(1);
    expect((await u.c.get('/api/payouts?mode=test')).body.data).toHaveLength(0);
    expect((await u.c.get('/api/balances?mode=live')).body.balances[0].available).toBe(490_000);
    // a LIVE withdrawal does not move by itself: only staff can
    await t.admin.run('UPDATE payouts SET created_at = ? WHERE id = ?', new Date(Date.now() - 5 * 86_400_000).toISOString(), ok.body.id);
    expect((await u.c.get('/api/payouts?mode=live')).body.data[0].status).toBe('pending');
  });

  it('paginates payouts and rejects unknown fields, small amounts and non-integers', async () => {
    const { c, session } = await signedUp(t);
    await pay(c, 1_000_000);
    await settle(session.account.id);
    for (let i = 0; i < 5; i++) await c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 + i });
    const p1 = (await c.get('/api/payouts?limit=2')).body;
    const p2 = (await c.get(`/api/payouts?limit=2&cursor=${p1.nextCursor}`)).body;
    const p3 = (await c.get(`/api/payouts?limit=2&cursor=${p2.nextCursor}`)).body;
    expect([...p1.data, ...p2.data, ...p3.data].map((p: { id: string }) => p.id)).toHaveLength(5);
    expect(new Set([...p1.data, ...p2.data, ...p3.data].map((p: { id: string }) => p.id)).size).toBe(5);
    expect(p3.nextCursor).toBeNull();
    for (const body of [
      { mode: 'test', currency: 'USD', amount: 10_000, status: 'paid' },
      { mode: 'test', currency: 'USD', amount: 99 },
      { currency: 'USD', amount: 10_000 },
      { mode: 'test', currency: 'USD', amount: 10_000.5 },
    ]) {
      expect((await c.post('/api/payouts', body)).status, JSON.stringify(body)).toBe(400);
    }
    // below the minimum (US$100.00) is a validation error that names the amount
    const small = await c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 9_999 });
    expect([small.status, small.body.error.code]).toEqual([400, 'validation_error']);
    expect(small.body.error.message).toBe('The minimum withdrawal is US$100.00.');
  });
});

describe('unauthenticated access', () => {
  it('every payments route answers 401', async () => {
    const anon = new Client(t.app);
    const routes: [string, string, unknown?][] = [
      ['GET', '/api/payments'],
      ['GET', '/api/payments/pay_x'],
      ['POST', '/api/payments/test', { amount: 1000, currency: 'USD' }],
      ['POST', '/api/payments/pay_x/refund', {}],
      ['GET', '/api/overview'],
      ['GET', '/api/balances'],
      ['GET', '/api/payouts'],
      ['POST', '/api/payouts', { mode: 'test', currency: 'USD', amount: 1000 }],
    ];
    for (const [m, url, body] of routes) {
      const r = await anon.req(m as 'GET', url, body);
      expect(r.status, `${m} ${url}`).toBe(401);
    }
  });
});
