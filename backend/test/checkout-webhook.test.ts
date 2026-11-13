import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ApiClient, STRIPE_ENV, approvedUser, createApiKey, makeApp, type TestCtx } from './helpers.js';
import { FakeStripe, paymentIntent, signPayload, stripeEvent } from './fake-stripe.js';

let t: TestCtx;
let fake: FakeStripe;
beforeAll(async () => {
  fake = new FakeStripe();
  t = await makeApp({ ...STRIPE_ENV }, { stripe: fake });
});
afterAll(async () => {
  await t.app.close();
});

const SECRET = { test: STRIPE_ENV.STRIPE_TEST_WEBHOOK_SECRET, live: STRIPE_ENV.STRIPE_LIVE_WEBHOOK_SECRET };

/** POSTs a signed event exactly like Stripe: raw JSON body, `Stripe-Signature` header, no cookie, no Origin. */
async function deliver(app: FastifyInstance, mode: string, event: object, opts: { secret?: string; header?: string; body?: string } = {}) {
  const payload = opts.body ?? JSON.stringify(event);
  const secret = opts.secret ?? SECRET[mode as 'test' | 'live'] ?? 'whsec_x';
  const r = await app.inject({
    method: 'POST',
    url: `/webhooks/stripe/${mode}`,
    headers: {
      'content-type': 'application/json',
      ...(opts.header === undefined
        ? { 'stripe-signature': signPayload(payload, secret) }
        : opts.header
          ? { 'stripe-signature': opts.header }
          : {}),
    },
    payload,
  });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}
const hook = (mode: string, event: object, opts?: Parameters<typeof deliver>[3]) => deliver(t.app, mode, event, opts);

async function merchant() {
  const u = await approvedUser(t);
  const secret = await createApiKey(u.c, 'test');
  return { ...u, api: new ApiClient(t.app, secret), accountId: u.session.account.id as string };
}
type M = Awaited<ReturnType<typeof merchant>>;
async function session(m: M, over: Record<string, unknown> = {}) {
  const r = await m.api.post('/v1/payment-sessions', { amount: 10_000, currency: 'usd', ...over });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const ref = (await t.db.one<{ provider_ref: string }>('SELECT provider_ref FROM checkout_sessions WHERE id = ?', r.body.id))!
    .provider_ref;
  return { id: r.body.id as string, ref };
}
/** The payment of a session (same id). It does not exist until the card has an outcome. */
const payment = (id: string) => t.db.one<Record<string, unknown>>('SELECT * FROM payments WHERE id = ?', id);
const row = async (id: string) => {
  const p = await payment(id);
  if (!p) throw new Error(`no payment row for ${id}`);
  return p;
};
const sessionStatus = async (id: string) =>
  (await t.db.one<{ status: string }>('SELECT status FROM checkout_sessions WHERE id = ?', id))!.status;
const ledger = async (id: string) =>
  (await t.db.all<{ type: string; amount: number }>('SELECT type, amount FROM ledger_entries WHERE ref_id = ? ORDER BY id', id)).map(
    (x) => [x.type, Number(x.amount)],
  );
const refundsOf = async (id: string) => (await ledger(id)).filter(([type]) => type === 'refund');
const audits = (type: string, id: string) => t.db.all('SELECT meta FROM audit_log WHERE type = ? AND meta LIKE ?', type, `%${id}%`);
const succeeded = (
  s: { id: string; ref: string },
  o: { amount?: number; currency?: string; mode?: string; paymentId?: string; brand?: string } = {},
  evtId?: string,
) =>
  stripeEvent(
    'payment_intent.succeeded',
    paymentIntent({
      id: s.ref,
      amount: o.amount ?? 10_000,
      currency: o.currency ?? 'usd',
      paymentId: o.paymentId ?? s.id,
      mode: o.mode ?? 'test',
      brand: o.brand,
    }),
    evtId,
  );
const failedEvt = (s: { id: string; ref: string }, error: Record<string, unknown>) =>
  stripeEvent(
    'payment_intent.payment_failed',
    paymentIntent({ id: s.ref, amount: 10_000, currency: 'usd', paymentId: s.id, mode: 'test', error }),
  );
const refundedEvt = (s: { id: string; ref: string }, total: number, amount = 10_000) =>
  stripeEvent('charge.refunded', {
    id: 'ch_1',
    object: 'charge',
    payment_intent: s.ref,
    amount,
    currency: 'usd',
    amount_refunded: total,
    metadata: { cashew_payment_id: s.id, cashew_mode: 'test' },
  });

describe('Stripe webhook: signature', () => {
  it('rejects missing, wrong, tampered, stale and cross-mode signatures with a bare 400', async () => {
    const m = await merchant();
    const s = await session(m);
    const evt = succeeded(s);
    const body = JSON.stringify(evt);
    const results = [
      await hook('test', evt, { header: '' }), // no header
      await hook('test', evt, { header: 'garbage' }),
      await hook('test', evt, { secret: 'whsec_wrong_secret' }),
      await hook('test', evt, { header: signPayload(body, SECRET.test), body: body.replace('10000', '1') }), // tampered after signing
      await hook('test', evt, { header: signPayload(body, SECRET.test, Math.floor(Date.now() / 1000) - 3_600) }), // outside the 5-minute tolerance
      await hook('live', evt, { secret: SECRET.test }), // signed with the TEST secret, sent to the LIVE endpoint
      await hook('test', evt, { secret: SECRET.live }),
    ];
    for (const r of results) {
      expect(r.status).toBe(400);
      expect(r.body.error).toMatchObject({ code: 'validation_error', message: 'Invalid webhook request.' });
      expect(r.body.error.fields).toBeUndefined();
    }
    expect(await payment(s.id)).toBeUndefined();
    expect(await sessionStatus(s.id)).toBe('open');
    expect(await t.db.all('SELECT 1 FROM provider_events')).toHaveLength(0);
  });

  it('404 for an unknown mode; 503 when a mode has no keys or no signing secret', async () => {
    expect((await hook('staging', succeeded({ id: 'x', ref: 'pi_x' }))).status).toBe(404);
    const bare = await makeApp();
    expect((await deliver(bare.app, 'test', {}, { secret: 'whsec_x' })).status).toBe(503);
    await bare.app.close();
    const noHook = await makeApp({ ...STRIPE_ENV, STRIPE_TEST_WEBHOOK_SECRET: '' }, { stripe: new FakeStripe() });
    expect((await deliver(noHook.app, 'test', {}, { secret: 'whsec_x' })).status).toBe(503);
    await noHook.app.close();
  });

  it('only accepts JSON', async () => {
    const r = await t.app.inject({
      method: 'POST',
      url: '/webhooks/stripe/test',
      headers: { 'content-type': 'text/plain', 'stripe-signature': 'x' },
      payload: 'hi',
    });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(r.statusCode).toBeLessThan(500);
  });

  it('does not change how the rest of the app parses JSON (encapsulated parser)', async () => {
    const m = await merchant();
    expect((await m.c.post('/api/payments/test', { amount: 1_000, currency: 'USD', outcome: 'succeeded' })).status).toBe(201);
  });
});

describe('Stripe webhook: payment_intent.succeeded', () => {
  it('books the payment, fee, ledger and balance — in the right mode only', async () => {
    const m = await merchant();
    const s = await session(m);
    const r = await hook('test', succeeded(s, { brand: 'visa' }));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ received: true });
    expect(await payment(s.id)).toMatchObject({
      id: s.id,
      status: 'succeeded',
      fee: 320,
      net: 9_680,
      card_brand: 'visa',
      failure_code: null,
    });
    expect(await sessionStatus(s.id)).toBe('completed');
    expect(await ledger(s.id)).toEqual([
      ['payment', 10_000],
      ['fee', -320],
    ]);
    expect(await audits('payment.succeeded', s.id)).toHaveLength(1);
    expect((await m.api.get('/v1/balance')).body.balances[0]).toEqual({ currency: 'USD', available: 0, pending: 9_680 });
    const live = new ApiClient(t.app, await createApiKey(m.c, 'live'));
    expect((await live.get('/v1/balance')).body.balances[0]).toEqual({ currency: 'USD', available: 0, pending: 0 });
    const dto = (await m.api.get(`/v1/payment-sessions/${s.id}`)).body;
    expect(dto).toMatchObject({ status: 'succeeded' });
    expect(dto).not.toHaveProperty('clientSecret');
    const e = (await t.db.one<{ available_on: string; created_at: string }>(
      'SELECT available_on, created_at FROM ledger_entries WHERE ref_id = ? LIMIT 1',
      s.id,
    ))!;
    expect((Date.parse(e.available_on) - Date.parse(e.created_at)) / 60_000).toBeCloseTo(2, 1); // test mode: simulated 2-minute settlement
  });

  it('EUR uses the EUR fee; card networks other than visa/mastercard are stored as null', async () => {
    const m = await merchant();
    const s = await session(m, { amount: 10_000, currency: 'eur' });
    await hook('test', succeeded(s, { currency: 'EUR', brand: 'amex' }));
    expect(await row(s.id)).toMatchObject({ status: 'succeeded', fee: 175, net: 9_825, card_brand: null });
    const s2 = await session(m);
    await hook('test', succeeded(s2, { brand: 'mastercard' }));
    expect((await row(s2.id)).card_brand).toBe('mastercard');
  });

  it('a replayed event is processed once; a re-delivery under another event id changes nothing either', async () => {
    const m = await merchant();
    const s = await session(m);
    const evt = succeeded(s, {}, 'evt_replay_1');
    expect((await hook('test', evt)).status).toBe(200);
    expect((await hook('test', evt)).status).toBe(200);
    expect((await hook('test', evt)).status).toBe(200);
    expect(await ledger(s.id)).toHaveLength(2);
    expect(await t.db.all("SELECT 1 FROM provider_events WHERE id = 'evt_replay_1'")).toHaveLength(1);
    expect(await audits('payment.succeeded', s.id)).toHaveLength(1);
    expect((await hook('test', succeeded(s, {}, 'evt_replay_2'))).status).toBe(200);
    expect(await ledger(s.id)).toHaveLength(2);
  });

  it('is atomic: when booking fails nothing is kept (not even the event id) and a retry succeeds', async () => {
    const m = await merchant();
    const s = await session(m);
    const evt = succeeded(s, {}, 'evt_atomic');
    await t.admin.script(`
      CREATE FUNCTION boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type = 'fee' THEN RAISE EXCEPTION 'boom'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER boom BEFORE INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION boom();`);
    const failed = await hook('test', evt);
    await t.admin.script('DROP TRIGGER boom ON ledger_entries; DROP FUNCTION boom()');
    expect(failed.status).toBe(500);
    expect(await payment(s.id)).toBeUndefined(); // the payment row was rolled back with everything else
    expect(await sessionStatus(s.id)).toBe('open');
    expect(await ledger(s.id)).toEqual([]);
    expect(await t.db.all("SELECT 1 FROM provider_events WHERE id = 'evt_atomic'")).toHaveLength(0);
    expect((await hook('test', evt)).status).toBe(200); // Stripe retries the same event
    expect((await row(s.id)).status).toBe('succeeded');
    expect(await ledger(s.id)).toHaveLength(2);
  });

  it('ignores (and audits) amount, currency, mode and payment-id mismatches; no money moves', async () => {
    const m = await merchant();
    const s = await session(m, { amount: 10_000 });
    const attempts = [
      await hook('test', succeeded(s, { amount: 1 })),
      await hook('test', succeeded(s, { currency: 'eur' })),
      await hook('test', succeeded(s, { mode: 'live' })), // our own metadata claims another mode
      await hook('test', succeeded(s, { paymentId: 'pay_someone_elses' })),
      await hook('live', succeeded(s, { mode: 'live' })), // valid LIVE signature, but this is a TEST payment
    ];
    for (const r of attempts) expect(r.status).toBe(200);
    expect(await payment(s.id)).toBeUndefined();
    expect(await ledger(s.id)).toEqual([]);
    expect(await audits('payment.mismatch', s.id)).toHaveLength(5);
    expect(JSON.stringify(await audits('payment.mismatch', s.id))).toContain('amount');
    expect((await m.api.get('/v1/balance')).body.balances[0].pending).toBe(0);
    await hook('test', succeeded(s)); // the genuine event still works afterwards
    expect((await row(s.id)).status).toBe('succeeded');
  });

  it('a success the provider reports for an expired session is still booked (the card was charged), once', async () => {
    const m = await merchant();
    const s = await session(m);
    await t.db.run("UPDATE checkout_sessions SET status = 'expired' WHERE id = ?", s.id);
    await hook('test', succeeded(s, {}, 'evt_late_1'));
    await hook('test', succeeded(s, {}, 'evt_late_2'));
    expect((await row(s.id)).status).toBe('succeeded');
    expect(await sessionStatus(s.id)).toBe('completed');
    expect(await ledger(s.id)).toHaveLength(2);
  });

  it('concurrent deliveries of the same success book the payment and the ledger once', async () => {
    const m = await merchant();
    const s = await session(m);
    const results = await Promise.all([1, 2, 3, 4, 5].map((i) => hook('test', succeeded(s, {}, i % 2 ? 'evt_conc_a' : `evt_conc_${i}`))));
    for (const r of results) expect(r.status).toBe(200);
    expect(await ledger(s.id)).toEqual([
      ['payment', 10_000],
      ['fee', -320],
    ]);
    expect(await t.db.all('SELECT 1 FROM payments WHERE id = ?', s.id)).toHaveLength(1);
  });

  it('unknown PaymentIntents and unknown event types are acknowledged and ignored', async () => {
    expect((await hook('test', succeeded({ id: 'pay_nothing', ref: 'pi_not_ours' }))).status).toBe(200);
    expect((await hook('test', stripeEvent('customer.created', { id: 'cus_1' }))).status).toBe(200);
    expect(
      (await hook('test', stripeEvent('payment_intent.created', { id: 'pi_1', amount: 1, currency: 'usd', metadata: {} }))).status,
    ).toBe(200);
    expect(await t.db.all("SELECT 1 FROM ledger_entries WHERE ref_id = 'pi_not_ours'")).toHaveLength(0);
  });
});

describe('Stripe webhook: failures, cancellations, card details', () => {
  it('payment_failed creates a failed payment with a normalised code', async () => {
    const m = await merchant();
    const run = async (error: Record<string, unknown>) => {
      const s = await session(m);
      await hook('test', failedEvt(s, error));
      return s;
    };
    expect(await row((await run({ code: 'card_declined', decline_code: 'insufficient_funds' })).id)).toMatchObject({
      status: 'failed',
      failure_code: 'insufficient_funds',
    });
    expect(await row((await run({ code: 'expired_card' })).id)).toMatchObject({ status: 'failed', failure_code: 'expired_card' });
    const generic = await run({ code: 'card_declined', decline_code: 'stolen_card', message: 'Your card was reported stolen' });
    expect(await row(generic.id)).toMatchObject({ status: 'failed', failure_code: 'card_declined' }); // no provider detail leaks into our data
    expect(await ledger(generic.id)).toEqual([]);
    expect(await audits('payment.failed', generic.id)).toHaveLength(1);
    expect(JSON.stringify(await audits('payment.failed', generic.id))).not.toContain('stolen');
  });

  it('a failed attempt can still be followed by a successful one; a success is never downgraded', async () => {
    const m = await merchant();
    const s = await session(m);
    await hook('test', failedEvt(s, { code: 'card_declined' }));
    expect((await row(s.id)).status).toBe('failed');
    await hook('test', succeeded(s));
    expect(await row(s.id)).toMatchObject({ id: s.id, status: 'succeeded', failure_code: null }); // the SAME payment row flipped
    expect(await t.db.all('SELECT 1 FROM payments WHERE id = ?', s.id)).toHaveLength(1);
    await hook('test', failedEvt(s, { code: 'card_declined' }));
    await hook(
      'test',
      stripeEvent('payment_intent.canceled', paymentIntent({ id: s.ref, amount: 10_000, currency: 'usd', paymentId: s.id, mode: 'test' })),
    );
    expect((await row(s.id)).status).toBe('succeeded');
    expect(await ledger(s.id)).toHaveLength(2);
  });

  it('payment_intent.canceled closes an open session as expired and creates NO payment; an existing payment is left alone', async () => {
    const m = await merchant();
    const s = await session(m);
    const cancel = (x: { id: string; ref: string }) =>
      hook(
        'test',
        stripeEvent(
          'payment_intent.canceled',
          paymentIntent({ id: x.ref, amount: 10_000, currency: 'usd', paymentId: x.id, mode: 'test' }),
        ),
      );
    await cancel(s);
    expect(await payment(s.id)).toBeUndefined();
    expect(await sessionStatus(s.id)).toBe('expired');
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.status).toBe('expired');
    const failed = await session(m);
    await hook('test', failedEvt(failed, { code: 'card_declined' }));
    await cancel(failed);
    expect((await row(failed.id)).status).toBe('failed');
  });

  it('charge.succeeded records the card network (either order relative to the PaymentIntent event)', async () => {
    const m = await merchant();
    const s = await session(m);
    await hook(
      'test',
      stripeEvent('charge.succeeded', {
        id: 'ch_1',
        object: 'charge',
        payment_intent: s.ref,
        amount: 10_000,
        currency: 'usd',
        payment_method_details: { type: 'card', card: { brand: 'mastercard' } },
        metadata: { cashew_payment_id: s.id },
      }),
    );
    expect(await payment(s.id)).toBeUndefined(); // seen on the session, no payment yet
    await hook('test', succeeded(s));
    expect(await row(s.id)).toMatchObject({ status: 'succeeded', card_brand: 'mastercard' });
  });
});

describe('Stripe webhook: refunds', () => {
  async function paid(m: M) {
    const s = await session(m);
    await hook('test', succeeded(s));
    return s;
  }

  it('charge.refunded books the refund: partial first, then the rest; replays and stale totals change nothing', async () => {
    const m = await merchant();
    const s = await paid(m);
    const part = refundedEvt(s, 3_000);
    await hook('test', part);
    await hook('test', part); // replay
    expect(await row(s.id)).toMatchObject({ status: 'succeeded', net: 6_680 });
    expect(await refundsOf(s.id)).toEqual([['refund', -3_000]]);
    await hook('test', refundedEvt(s, 10_000));
    expect(await row(s.id)).toMatchObject({ status: 'refunded', net: 0 });
    await hook('test', refundedEvt(s, 3_000)); // an older event arriving late: nothing to add
    expect(await refundsOf(s.id)).toEqual([
      ['refund', -3_000],
      ['refund', -7_000],
    ]);
    expect(await audits('payment.refunded', s.id)).toHaveLength(2);
  });

  it('a refund made through our API and then reported by the webhook is booked exactly once', async () => {
    const m = await merchant();
    const s = await paid(m);
    expect((await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, { amount: 4_000 })).status).toBe(201);
    await hook('test', refundedEvt(s, 4_000));
    expect(await refundsOf(s.id)).toEqual([['refund', -4_000]]);
    await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, {}); // the rest
    await hook('test', refundedEvt(s, 10_000));
    expect((await row(s.id)).status).toBe('refunded');
    expect((await refundsOf(s.id)).reduce((a, [, n]) => a + Number(n), 0)).toBe(-10_000);
  });

  it('a refund reported before the API response is booked is not counted twice', async () => {
    const m = await merchant();
    const s = await paid(m);
    const orig = fake.refunds.create;
    fake.refunds.create = async (p, o) => {
      await hook('test', refundedEvt(s, p.amount)); // the webhook wins the race
      return orig(p, o);
    };
    try {
      expect((await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, { amount: 2_500 })).status).toBe(201);
    } finally {
      fake.refunds.create = orig;
    }
    expect(await refundsOf(s.id)).toEqual([['refund', -2_500]]);
  });

  it('refund events that disagree with our payment, or for unpaid payments, are ignored', async () => {
    const m = await merchant();
    const s = await paid(m);
    await hook('test', refundedEvt(s, 5_000, 9_999)); // charge amount differs from the payment
    expect(await refundsOf(s.id)).toEqual([]);
    expect(await audits('payment.mismatch', s.id)).toHaveLength(1);
    const unpaid = await session(m);
    await hook('test', refundedEvt(unpaid, 5_000));
    expect(await ledger(unpaid.id)).toEqual([]);
    expect(await payment(unpaid.id)).toBeUndefined();
  });
});
