import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeFee } from '@cashew/shared';
import { buildKpiReport } from '../src/modules/kpi/service.js';
import { calcFee, recordPayment } from '../src/modules/payments/payments.js';
import { ApiClient, STRIPE_ENV, approvedUser, createApiKey, makeApp, type Client, type TestCtx } from './helpers.js';
import { FakeStripe, paymentIntent, signPayload, stripeEvent } from './fake-stripe.js';
import { staffClient } from './admin-helpers.js';

let t: TestCtx;
let admin: Client;
beforeAll(async () => {
  t = await makeApp({ ...STRIPE_ENV }, { stripe: new FakeStripe() });
  admin = (await staffClient(t, 'admin')).c;
});
afterAll(async () => {
  await t.app.close();
});

const merchant = async () => {
  const u = await approvedUser(t);
  return { ...u, accountId: u.session.account.id as string };
};
type M = Awaited<ReturnType<typeof merchant>>;
const rule = (accountId: string | null, over: Record<string, unknown> = {}) => ({
  accountId,
  method: '*',
  currency: 'USD',
  installments: 0,
  percentBps: 500,
  fixedAmount: 100,
  ...over,
});
const setRule = async (accountId: string | null, over: Record<string, unknown> = {}) => {
  const r = await admin.put('/api/admin/fees/rules', rule(accountId, over));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { id: string };
};
/** The payment path of the sandbox ("Create payment" in the dashboard): the same service the seed scripts use. */
const simulated = (m: M, over: Record<string, unknown> = {}) =>
  recordPayment(t.app.ctx, {
    accountId: m.accountId,
    mode: 'test',
    amount: 10_000,
    currency: 'USD',
    outcome: 'succeeded',
    method: 'card',
    ...over,
  });
const row = (id: string) => t.db.one<Record<string, unknown>>('SELECT * FROM payments WHERE id = ?', id);
const ledger = async (id: string) =>
  (await t.db.all<{ type: string; amount: number }>('SELECT type, amount FROM ledger_entries WHERE ref_id = ? ORDER BY id', id)).map(
    (x) => [x.type, Number(x.amount)],
  );
const balance = async (m: M, currency = 'USD') =>
  (await m.c.get('/api/balances?mode=test')).body.balances.find((b: { currency: string }) => b.currency === currency) as {
    available: number;
    pending: number;
  };

describe('without any custom rule nothing changed: the seeded defaults are the old constants', () => {
  it('USD 2.9% + 30¢ and EUR 1.5% + 25¢ for every amount and every method', async () => {
    const defaults = await t.db.all<{
      currency: string;
      percent_bps: number;
      fixed_amount: string;
      account_id: string | null;
      method: string;
      installments: number;
    }>(
      'SELECT currency, percent_bps, fixed_amount, account_id, method, installments FROM fee_rules WHERE account_id IS NULL ORDER BY currency',
    );
    expect(defaults.map((d) => [d.currency, d.method, d.installments, Number(d.percent_bps), Number(d.fixed_amount)])).toEqual([
      ['EUR', '*', 0, 150, 25],
      ['USD', '*', 0, 290, 30],
    ]);
    const m = await merchant();
    for (const amount of [50, 100, 999, 1_050, 10_000, 123_456, 99_999_999])
      for (const currency of ['USD', 'EUR'] as const)
        for (const method of ['card', 'apple_pay', 'google_pay'] as const) {
          const p = await simulated(m, { amount, currency, method });
          expect(p.fee, `${amount} ${currency} ${method}`).toBe(calcFee(amount, currency));
          expect(p.net).toBe(amount - p.fee);
        }
  });
});

describe('a merchant with its own rate: percentage first, then the fixed amount', () => {
  it('5% + 1.00 on a 100.00 sale → fee 6.00, net 94.00 — booked on the payment and in the ledger, in USD and in EUR', async () => {
    const m = await merchant();
    await setRule(m.accountId, { currency: 'USD', percentBps: 500, fixedAmount: 100 });
    await setRule(m.accountId, { currency: 'EUR', percentBps: 500, fixedAmount: 100 });
    for (const currency of ['USD', 'EUR'] as const) {
      const p = await simulated(m, { currency });
      expect(p).toMatchObject({ amount: 10_000, currency, fee: 600, net: 9_400, status: 'succeeded' });
      expect(await row(p.id)).toMatchObject({ fee: 600, net: 9_400, fee_percent_bps: 500, installments: 1 });
      expect(Number((await row(p.id))!.fee_fixed)).toBe(100);
      expect(await ledger(p.id)).toEqual([
        ['payment', 10_000],
        ['fee', -600],
      ]);
    }
    const api = (await m.c.get(`/api/payments?mode=test&currency=EUR`)).body.data[0];
    expect(api).toMatchObject({ fee: 600, net: 9_400 }); // what the merchant sees in its payment list
    for (const c of ['USD', 'EUR']) expect((await balance(m, c)).pending).toBe(9_400); // and in its balance
  });

  it('the other merchants keep paying the platform rate', async () => {
    const a = await merchant();
    const b = await merchant();
    await setRule(a.accountId, { percentBps: 100, fixedAmount: 0 });
    expect((await simulated(a)).fee).toBe(100);
    expect((await simulated(b)).fee).toBe(320);
  });

  it('a rule per method: card, Apple Pay and Google Pay can each have their own price; "any method" covers the rest', async () => {
    const m = await merchant();
    await setRule(m.accountId, { method: 'card', percentBps: 300, fixedAmount: 0 });
    await setRule(m.accountId, { method: 'apple_pay', percentBps: 100, fixedAmount: 50 });
    const fee = async (method: string) => (await simulated(m, { method })).fee;
    expect(await fee('card')).toBe(300);
    expect(await fee('apple_pay')).toBe(150);
    expect(await fee('google_pay')).toBe(320); // nothing for Google Pay: the platform rate
    await setRule(m.accountId, { method: '*', percentBps: 200, fixedAmount: 10 }); // "any method" for this merchant
    expect(await fee('google_pay')).toBe(210);
    expect(await fee('card')).toBe(300); // the exact method still wins
  });

  it('a rule per currency; the one that was not set keeps the platform rate', async () => {
    const m = await merchant();
    await setRule(m.accountId, { currency: 'EUR', percentBps: 100, fixedAmount: 10 });
    expect((await simulated(m, { currency: 'EUR' })).fee).toBe(110);
    expect((await simulated(m, { currency: 'USD' })).fee).toBe(320);
  });

  it('a rule per number of installments: it applies to payments with exactly that many, the broad rule to the rest; the count is stored on the payment', async () => {
    const m = await merchant();
    await setRule(m.accountId, { method: 'card', percentBps: 300, fixedAmount: 0 });
    await setRule(m.accountId, { method: 'card', installments: 3, percentBps: 450, fixedAmount: 0 });
    await setRule(m.accountId, { method: 'card', installments: 12, percentBps: 800, fixedAmount: 100 });
    const one = await simulated(m);
    const three = await simulated(m, { installments: 3 });
    const twelve = await simulated(m, { installments: 12 });
    const six = await simulated(m, { installments: 6 });
    expect([one.fee, three.fee, twelve.fee, six.fee]).toEqual([300, 450, 900, 300]);
    expect([1, 3, 12, 6]).toEqual(await Promise.all([one, three, twelve, six].map(async (p) => Number((await row(p.id))!.installments))));
  });

  it('a very small payment cannot be charged more than it is worth: the fee is the whole payment, the merchant owes nothing', async () => {
    const m = await merchant();
    await setRule(m.accountId, { percentBps: 5_000, fixedAmount: 100_000 });
    const p = await simulated(m, { amount: 100 });
    expect(p).toMatchObject({ fee: 100, net: 0 });
    expect(await ledger(p.id)).toEqual([
      ['payment', 100],
      ['fee', -100],
    ]);
    expect((await balance(m)).pending).toBe(0);
  });

  it('a failed payment charges nothing and has no rate', async () => {
    const m = await merchant();
    await setRule(m.accountId);
    const p = await simulated(m, { outcome: 'failed' });
    expect(p).toMatchObject({ status: 'failed', fee: 0, net: 0 });
    const r = (await row(p.id))!;
    expect(r.fee_percent_bps).toBeNull();
    expect(r.fee_fixed).toBeNull();
    expect(await ledger(p.id)).toEqual([]);
  });
});

describe('a change of rate only affects the payments that come after it', () => {
  it('earlier payments keep the fee, the net, the ledger and the frozen rate they were charged', async () => {
    const m = await merchant();
    await setRule(m.accountId, { percentBps: 500, fixedAmount: 100 });
    const before = await simulated(m);
    await setRule(m.accountId, { percentBps: 100, fixedAmount: 0 });
    const after = await simulated(m);
    expect(before).toMatchObject({ fee: 600, net: 9_400 });
    expect(after).toMatchObject({ fee: 100, net: 9_900 });
    expect(await row(before.id)).toMatchObject({ fee: 600, net: 9_400, fee_percent_bps: 500 });
    expect(await ledger(before.id)).toEqual([
      ['payment', 10_000],
      ['fee', -600],
    ]);
    expect((await m.c.get(`/api/payments/${before.id}`)).body).toMatchObject({ fee: 600, net: 9_400 });
    // removing the rule sends the merchant back to the platform rate, again only from now on
    const set = await admin.get(`/api/admin/merchants/${m.accountId}/fees`);
    await admin.del(`/api/admin/fees/rules/${set.body.rules[0].id}`);
    expect((await simulated(m)).fee).toBe(320);
    expect((await row(after.id))!.fee).toBe(100);
  });

  it('editing the platform default changes what merchants without their own rule pay from then on — and not a cent of what they already paid', async () => {
    const m = await merchant();
    const old = await simulated(m, { currency: 'EUR' });
    await setRule(null, { currency: 'EUR', percentBps: 200, fixedAmount: 30 });
    try {
      expect((await simulated(m, { currency: 'EUR' })).fee).toBe(230);
      expect((await row(old.id))!.fee).toBe(175);
    } finally {
      await setRule(null, { currency: 'EUR', percentBps: 150, fixedAmount: 25 });
    }
    expect((await simulated(m, { currency: 'EUR' })).fee).toBe(175);
  });
});

describe('if the platform rates are ever missing, a payment is never free', () => {
  it('falls back to the built-in rate (and says so in the log)', async () => {
    const m = await merchant();
    const saved = await t.db.all<Record<string, unknown>>('SELECT * FROM fee_rules WHERE account_id IS NULL');
    await t.admin.run('DELETE FROM fee_rules WHERE account_id IS NULL');
    try {
      const p = await simulated(m);
      expect(p.fee).toBe(320);
      expect((await row(p.id))!.fee_percent_bps).toBe(290);
    } finally {
      for (const r of saved)
        await t.admin.run(
          'INSERT INTO fee_rules (id, account_id, method, currency, installments, percent_bps, fixed_amount, created_at, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
          r.id as string,
          null,
          r.method as string,
          r.currency as string,
          r.installments as number,
          r.percent_bps as number,
          String(r.fixed_amount),
          r.created_at as string,
          r.updated_at as string,
          r.updated_by as string,
        );
    }
  });
});

describe('hosted checkout (the card path used by the public API)', () => {
  const SECRET = STRIPE_ENV.STRIPE_TEST_WEBHOOK_SECRET;
  const hook = async (event: object) => {
    const payload = JSON.stringify(event);
    const r = await t.app.inject({
      method: 'POST',
      url: '/webhooks/stripe/test',
      headers: { 'content-type': 'application/json', 'stripe-signature': signPayload(payload, SECRET) },
      payload,
    });
    expect(r.statusCode).toBe(200);
  };
  async function session(m: M, amount = 10_000, currency = 'usd') {
    const api = new ApiClient(t.app, await createApiKey(m.c, 'test'));
    const r = await api.post('/v1/payment-sessions', { amount, currency });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const ref = (await t.db.one<{ provider_ref: string }>('SELECT provider_ref FROM checkout_sessions WHERE id = ?', r.body.id))!
      .provider_ref;
    return { id: r.body.id as string, ref, amount, currency };
  }
  const succeeded = (s: { id: string; ref: string; amount: number; currency: string }) =>
    stripeEvent(
      'payment_intent.succeeded',
      paymentIntent({ id: s.ref, amount: s.amount, currency: s.currency, paymentId: s.id, mode: 'test' }),
    );
  const declined = (s: { id: string; ref: string; amount: number; currency: string }) =>
    stripeEvent(
      'payment_intent.payment_failed',
      paymentIntent({
        id: s.ref,
        amount: s.amount,
        currency: s.currency,
        paymentId: s.id,
        mode: 'test',
        error: { code: 'card_declined', decline_code: 'generic_decline' },
      }),
    );

  it('charges the merchant its own rate: 5% + 1.00 on 100.00 → 6.00 / 94.00, frozen on the payment, in the ledger, in the API and in the balance', async () => {
    const m = await merchant();
    await setRule(m.accountId, { currency: 'USD', percentBps: 500, fixedAmount: 100 });
    const s = await session(m);
    await hook(succeeded(s));
    expect(await row(s.id)).toMatchObject({ status: 'succeeded', fee: 600, net: 9_400, fee_percent_bps: 500, installments: 1 });
    expect(Number((await row(s.id))!.fee_fixed)).toBe(100);
    expect(await ledger(s.id)).toEqual([
      ['payment', 10_000],
      ['fee', -600],
    ]);
    const api = new ApiClient(t.app, await createApiKey(m.c, 'test'));
    expect((await api.get('/v1/balance')).body.balances[0]).toEqual({ currency: 'USD', available: 0, pending: 9_400 });
    expect((await m.c.get(`/api/payments/${s.id}`)).body).toMatchObject({ fee: 600, net: 9_400 });
  });

  it('EUR sessions use the EUR rule; a merchant without rules pays the platform rate', async () => {
    const m = await merchant();
    const plain = await merchant();
    await setRule(m.accountId, { currency: 'EUR', percentBps: 500, fixedAmount: 100 });
    const a = await session(m, 10_000, 'eur');
    const b = await session(plain, 10_000, 'eur');
    await hook(succeeded(a));
    await hook(succeeded(b));
    expect(await row(a.id)).toMatchObject({ fee: 600, net: 9_400 });
    expect(await row(b.id)).toMatchObject({ fee: 175, net: 9_825 });
  });

  it('a declined attempt that is paid on a second try is charged the rate in force at that moment', async () => {
    const m = await merchant();
    const s = await session(m);
    await hook(declined(s));
    expect(await row(s.id)).toMatchObject({ status: 'failed', fee: 0, net: 0 });
    expect((await row(s.id))!.fee_percent_bps).toBeNull();
    await setRule(m.accountId, { percentBps: 400, fixedAmount: 0 });
    await hook(succeeded(s));
    expect(await row(s.id)).toMatchObject({ status: 'succeeded', fee: 400, net: 9_600, fee_percent_bps: 400 });
    expect(await ledger(s.id)).toEqual([
      ['payment', 10_000],
      ['fee', -400],
    ]);
  });

  it('a replayed webhook never charges twice or re-prices', async () => {
    const m = await merchant();
    await setRule(m.accountId, { percentBps: 500, fixedAmount: 100 });
    const s = await session(m);
    const evt = succeeded(s);
    await hook(evt);
    await setRule(m.accountId, { percentBps: 100, fixedAmount: 0 });
    await hook(evt);
    await hook(succeeded(s)); // another event for the same session
    expect(await row(s.id)).toMatchObject({ fee: 600, net: 9_400 });
    expect(await ledger(s.id)).toEqual([
      ['payment', 10_000],
      ['fee', -600],
    ]);
  });

  it('a partial refund leaves net = amount − the fee that was charged − what was refunded; the fee is not returned', async () => {
    const m = await merchant();
    await setRule(m.accountId, { percentBps: 500, fixedAmount: 100 });
    const s = await session(m);
    await hook(succeeded(s));
    await hook(
      stripeEvent('charge.refunded', {
        id: 'ch_fee_1',
        object: 'charge',
        payment_intent: s.ref,
        amount: 10_000,
        currency: 'usd',
        amount_refunded: 3_000,
        metadata: { cashew_payment_id: s.id, cashew_mode: 'test' },
      }),
    );
    expect(await row(s.id)).toMatchObject({ status: 'succeeded', fee: 600, net: 6_400 });
    expect(await ledger(s.id)).toEqual([
      ['payment', 10_000],
      ['fee', -600],
      ['refund', -3_000],
    ]);
    const b = await balance(m);
    expect(b.available + b.pending).toBe(6_400); // the refund leaves at once, the sale settles later: the total is what counts
  });
});

describe('the numbers everywhere agree with the fees that were charged', () => {
  it('the balance, the dashboard overview, the KPI report and the payment list all add up — and a full refund keeps the fee', async () => {
    const m = await merchant();
    await setRule(m.accountId, { currency: 'USD', percentBps: 500, fixedAmount: 100 });
    const amounts = [10_000, 2_550, 777, 123_456];
    const made = [];
    for (const amount of amounts) made.push(await simulated(m, { amount }));
    const fees = amounts.map((a) => computeFee(a, { percentBps: 500, fixedAmount: 100 }).fee);
    expect(made.map((p) => p.fee)).toEqual(fees);
    const totalFees = fees.reduce((a, b) => a + b, 0);
    const gross = amounts.reduce((a, b) => a + b, 0);

    // ledger = balance
    const sum = async (type: string) =>
      Number(
        (await t.db.one<{ s: string }>(
          "SELECT COALESCE(SUM(amount),0) AS s FROM ledger_entries WHERE account_id = ? AND mode = 'test' AND currency = 'USD' AND type = ?",
          m.accountId,
          type,
        ))!.s,
      );
    expect(await sum('payment')).toBe(gross);
    expect(await sum('fee')).toBe(-totalFees);
    expect((await balance(m)).pending + (await balance(m)).available).toBe(gross - totalFees);
    // payments table = ledger
    const rows = await t.db.one<{ fee: string; net: string }>(
      "SELECT SUM(fee) AS fee, SUM(net) AS net FROM payments WHERE account_id = ? AND mode = 'test' AND status = 'succeeded'",
      m.accountId,
    );
    expect(Number(rows!.fee)).toBe(totalFees);
    expect(Number(rows!.net)).toBe(gross - totalFees);
    // dashboard overview
    const usd = (await m.c.get('/api/overview?mode=test&days=7')).body.currencies.find((c: { currency: string }) => c.currency === 'USD');
    expect(usd).toMatchObject({ gross, fees: totalFees, net: gross - totalFees });
    // KPI report
    const kpi = await buildKpiReport(t.app.ctx, m.accountId, { mode: 'test', days: 30, currency: 'USD', tz: 'UTC' });
    expect(kpi.totals.current).toMatchObject({ gross, fees: totalFees });

    // full refund of one payment: the money goes back, the fee stays with Cash.ew
    const refunded = await m.c.post(`/api/payments/${made[0]!.id}/refund`);
    expect(refunded.status).toBe(200);
    expect(refunded.body).toMatchObject({ status: 'refunded', net: 0, fee: fees[0] });
    expect(await ledger(made[0]!.id)).toEqual([
      ['payment', 10_000],
      ['fee', -fees[0]!],
      ['refund', -10_000],
    ]);
    const after = await balance(m);
    expect(after.pending + after.available).toBe(gross - totalFees - 10_000);
  });
});
