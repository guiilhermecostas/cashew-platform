import { randomInt } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CheckoutPublicSchema, PaymentSessionSchema, WebhookEventPayloadSchema, MBWAY_TEST_NUMBERS, type Mode } from '@cashew/shared';
import { reconcileCharge, sweepMbway } from '../src/modules/checkout/mbway.js';
import { ApiClient, Client, approvedUser, createApiKey, makeApp, tamper, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const ctx = () => t.app.ctx;
/** A merchant with a test key (`api` is its server) and a webhook endpoint listening to payments. */
async function merchant(mode: Mode = 'test') {
  const u = await approvedUser(t);
  const secret = await createApiKey(u.c, mode);
  const hook = await u.c.post('/api/developers/webhooks', {
    url: 'https://hooks.example.com/cashew',
    events: ['payment.succeeded', 'payment.failed'],
    mode,
  });
  return { ...u, secret, api: new ApiClient(t.app, secret), accountId: u.session.account.id as string, hook };
}
const CUSTOMER = { name: 'Rita Almeida', phone: '912345678', taxId: '123456789' };
/** A fresh valid mobile number per call (a phone may be asked 3 times an hour, so tests must not share one). Never one of the test numbers. */
const freshPhone = () => `91${randomInt(1_100_000, 9_999_999)}`;
const mbway = (api: ApiClient, over: Record<string, unknown> = {}, headers?: Record<string, string>) =>
  api.post(
    '/v1/payment-sessions',
    { amount: 10_000, currency: 'eur', paymentMethod: 'mbway', customer: { ...CUSTOMER, phone: freshPhone() }, ...over },
    headers,
  );
const customerFor = (phone: string) => ({ ...CUSTOMER, phone });
const hosted = (over: Record<string, unknown> = {}) => ({ ...CUSTOMER, phone: freshPhone(), ...over });
const chargeOf = (sessionId: string) =>
  t.db.one<{
    id: string;
    status: string;
    failure_code: string | null;
    vat_amount: string;
    total_amount: string;
    phone_masked: string;
    provider: string;
  }>('SELECT * FROM mbway_charges WHERE session_id = ? ORDER BY created_at DESC, id DESC LIMIT 1', sessionId);
/** Moves the simulator's clock: every waiting charge is checked as if `seconds` had passed. */
const later = (seconds: number) => sweepMbway(ctx(), new Date(Date.now() + seconds * 1000));
const paymentOf = (id: string) =>
  t.db.one<{
    status: string;
    method: string;
    amount: string;
    fee: string;
    net: string;
    vat_amount: string;
    customer_total: string | null;
    failure_code: string | null;
    card_brand: string | null;
  }>('SELECT status, method, amount, fee, net, vat_amount, customer_total, failure_code, card_brand FROM payments WHERE id = ?', id);

describe('MB WAY through the API (test mode: the simulator)', () => {
  it('creates the session AND asks the customer: open + mbway.awaiting_approval, with the VAT breakdown, and no payment yet', async () => {
    const m = await merchant();
    const r = await mbway(m.api, { description: 'Online course', metadata: { order: '42' }, customer: customerFor('912345678') });
    expect(r.status).toBe(201);
    const s = PaymentSessionSchema.parse(r.body);
    expect(s).toMatchObject({ amount: 10_000, currency: 'EUR', status: 'open', paymentMethods: ['mbway'], mode: 'test' });
    expect(s.mbway).toMatchObject({
      status: 'awaiting_approval',
      phone: '+351 91•••••78',
      amount: 10_000,
      vat: { rate: 0.23, amount: 2_300 },
      totalAmount: 12_300,
      failureCode: null,
    });
    expect(Date.parse(s.mbway!.expiresAt)).toBeGreaterThan(Date.now());
    expect(await paymentOf(s.id)).toBeFalsy(); // a pending MB WAY payment is a session, never a payment (ADR-0010)
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.mbway.status).toBe('awaiting_approval');
  });

  it('approved: the payment is booked on the BASE amount; the fee is calculated on it; VAT is kept apart; the webhook announces it with the mbway data', async () => {
    const m = await merchant();
    const s = (await mbway(m.api, { customer: customerFor('912345699') })).body;
    await later(6);
    const got = (await m.api.get(`/v1/payment-sessions/${s.id}`)).body;
    expect(got).toMatchObject({
      status: 'succeeded',
      paymentMethod: 'mbway',
      mbway: { status: 'succeeded', failureCode: null, totalAmount: 12_300 },
    });
    // €100.00 base: the default EUR fee is 1.5% + €0.25 = €1.75, taken from the BASE amount only
    expect(await paymentOf(s.id)).toMatchObject({
      status: 'succeeded',
      method: 'mbway',
      amount: 10_000,
      fee: 175,
      net: 9_825,
      vat_amount: 2_300,
      customer_total: 12_300,
      card_brand: null,
    });
    const ledger = await t.db.all<{ type: string; amount: string }>(
      'SELECT type, amount FROM ledger_entries WHERE ref_id = ? ORDER BY id',
      s.id,
    );
    expect(ledger.map((l) => [l.type, Number(l.amount)])).toEqual([
      ['payment', 10_000],
      ['fee', -175],
    ]);
    // the dashboard payment shows the breakdown
    const list = (await m.c.get('/api/payments?mode=test')).body.data;
    expect(list.find((p: { id: string }) => p.id === s.id)).toMatchObject({
      method: 'mbway',
      amount: 10_000,
      vatAmount: 2_300,
      customerTotal: 12_300,
      cardBrand: null,
    });
    // exactly one outbound event, with the documented object
    const ev = await t.db.all<{ type: string; payload: string }>(
      'SELECT type, payload FROM webhook_events WHERE account_id = ?',
      m.accountId,
    );
    expect(ev.map((e) => e.type)).toEqual(['payment.succeeded']);
    const payload = WebhookEventPayloadSchema.parse(JSON.parse(ev[0]!.payload));
    expect(payload.data.object).toMatchObject({
      id: s.id,
      status: 'succeeded',
      paymentMethod: 'mbway',
      mbway: { status: 'succeeded', phone: '+351 91•••••99' },
    });
  });

  it('checking again (a poll, the sweeper, a second process) never books twice', async () => {
    const m = await merchant();
    const s = (await mbway(m.api)).body;
    const c = (await chargeOf(s.id))!;
    const later6 = new Date(Date.now() + 6000);
    const results = await Promise.all([
      reconcileCharge(ctx(), c.id, later6),
      reconcileCharge(ctx(), c.id, later6),
      reconcileCharge(ctx(), c.id, later6),
    ]);
    expect(results.filter((r) => r === 'succeeded')).toHaveLength(1);
    await later(7);
    expect(
      Number((await t.db.one<{ n: string }>("SELECT COUNT(*) AS n FROM ledger_entries WHERE ref_id = ? AND type = 'payment'", s.id))!.n),
    ).toBe(1);
    expect(Number((await t.db.one<{ n: string }>('SELECT COUNT(*) AS n FROM webhook_events WHERE account_id = ?', m.accountId))!.n)).toBe(
      1,
    );
  });

  const scenarios: Array<[string, string, string, number, string]> = [
    ['declined', '910000002', 'mbway_declined', 4, 'failed'],
    ['rejected', '910000005', 'mbway_rejected', 4, 'failed'],
  ];
  for (const [name, phone, code, wait, status] of scenarios)
    it(`the "${name}" test number fails with ${code} after a few seconds: a failed payment, no money, payment.failed announced`, async () => {
      const m = await merchant();
      const s = (await mbway(m.api, { customer: customerFor(phone) })).body;
      expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.mbway.status).toBe('awaiting_approval');
      await later(wait);
      const got = (await m.api.get(`/v1/payment-sessions/${s.id}`)).body;
      expect(got).toMatchObject({ status, mbway: { status: 'failed', failureCode: code } });
      expect(await paymentOf(s.id)).toMatchObject({ status: 'failed', method: 'mbway', fee: 0, net: 0, failure_code: code });
      expect(Number((await t.db.one<{ n: string }>('SELECT COUNT(*) AS n FROM ledger_entries WHERE ref_id = ?', s.id))!.n)).toBe(0);
      const ev = await t.db.all<{ type: string }>('SELECT type FROM webhook_events WHERE account_id = ?', m.accountId);
      expect(ev.map((e) => e.type)).toEqual(['payment.failed']);
    });

  it('the "expired" test number: nobody answers, the request expires after 2 minutes and the payment fails with mbway_expired', async () => {
    const m = await merchant();
    const s = (await mbway(m.api, { customer: customerFor('910000003') })).body;
    await later(60);
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.mbway.status).toBe('awaiting_approval');
    await later(121);
    const got = (await m.api.get(`/v1/payment-sessions/${s.id}`)).body;
    expect(got).toMatchObject({ status: 'failed', mbway: { status: 'expired', failureCode: 'mbway_expired' } });
    expect(await paymentOf(s.id)).toMatchObject({ status: 'failed', failure_code: 'mbway_expired' });
  });

  it('the "unavailable" test number: 503 processor_unavailable and NOTHING is created', async () => {
    const m = await merchant();
    const before = Number(
      (await t.db.one<{ n: string }>('SELECT COUNT(*) AS n FROM checkout_sessions WHERE account_id = ?', m.accountId))!.n,
    );
    const r = await mbway(m.api, { customer: customerFor('910000004') });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('processor_unavailable');
    expect(
      Number((await t.db.one<{ n: string }>('SELECT COUNT(*) AS n FROM checkout_sessions WHERE account_id = ?', m.accountId))!.n),
    ).toBe(before);
    expect(Number((await t.db.one<{ n: string }>('SELECT COUNT(*) AS n FROM mbway_charges WHERE account_id = ?', m.accountId))!.n)).toBe(0);
  });

  it('every documented test number exists, and any other valid Portuguese mobile approves', async () => {
    expect(MBWAY_TEST_NUMBERS.map((n) => n.phone)).toEqual(['910000001', '910000002', '910000003', '910000004', '910000005']);
    const m = await merchant();
    const s = (await mbway(m.api, { customer: customerFor('+351 93 456 7890') })).body;
    await later(6);
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.status).toBe('succeeded');
  });

  it('a failed attempt can be followed by a new one on the same link (hosted page), which can succeed', async () => {
    const m = await merchant();
    const s = (await mbway(m.api, { paymentMethod: undefined, customer: undefined, paymentMethods: ['card', 'mbway'] })).body;
    const page = new Client(t.app, { ip: '203.0.113.9' });
    const first = await page.post(`/api/checkout/${s.id}/mbway`, customerFor('910000002'));
    expect(first.status).toBe(200);
    await later(4);
    expect((await page.get(`/api/checkout/${s.id}/status`)).body).toMatchObject({
      status: 'failed',
      mbway: { status: 'failed', failureCode: 'mbway_declined' },
    });
    const second = await page.post(`/api/checkout/${s.id}/mbway`, customerFor('910000001'));
    expect(second.status).toBe(200);
    expect(second.body.mbway.status).toBe('awaiting_approval');
    await later(6);
    expect((await page.get(`/api/checkout/${s.id}/status`)).body).toMatchObject({ status: 'succeeded', mbway: { status: 'succeeded' } });
    expect(await paymentOf(s.id)).toMatchObject({ status: 'succeeded', method: 'mbway', fee: 175 });
    // two announcements in the end: the failure, then the success (the merchant sees what happened)
    const ev = await t.db.all<{ type: string }>(
      'SELECT type FROM webhook_events WHERE account_id = ? ORDER BY created_at, id',
      m.accountId,
    );
    expect(ev.map((e) => e.type)).toEqual(['payment.failed', 'payment.succeeded']);
  });
});

describe('validation: MB WAY has its own error codes', () => {
  it('USD is refused with mbway_currency_must_be_eur', async () => {
    const m = await merchant();
    for (const body of [
      { currency: 'usd' },
      { currency: 'usd', paymentMethod: undefined, customer: undefined, paymentMethods: ['card', 'mbway'] },
    ]) {
      const r = await mbway(m.api, body);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('mbway_currency_must_be_eur');
    }
  });
  it('a bad phone is mbway_phone_invalid and a bad NIF is mbway_tax_id_invalid; neither is echoed back', async () => {
    const m = await merchant();
    const phone = await mbway(m.api, { customer: { ...CUSTOMER, phone: '812345678' } });
    expect(phone.status).toBe(400);
    expect(phone.body.error.code).toBe('mbway_phone_invalid');
    expect(phone.raw).not.toContain('812345678');
    const nif = await mbway(m.api, { customer: { ...CUSTOMER, taxId: '123456780' } });
    expect(nif.status).toBe(400);
    expect(nif.body.error.code).toBe('mbway_tax_id_invalid');
    expect(nif.raw).not.toContain('123456780');
  });
  it('MB WAY without a customer, both method fields, a customer on a card link and unknown methods are plain validation errors', async () => {
    const m = await merchant();
    for (const body of [
      { customer: undefined },
      { paymentMethods: ['mbway'] },
      { paymentMethod: 'paypal' },
      { paymentMethod: 'card', customer: CUSTOMER },
    ]) {
      const r = await mbway(m.api, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error.code).toBe('validation_error');
    }
  });
  it('card links are exactly as before: USD works, and the session carries no MB WAY fields', async () => {
    const m = await merchant();
    const r = await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'usd' });
    expect(r.status).toBe(201);
    expect(r.body).not.toHaveProperty('mbway');
    expect(r.body).not.toHaveProperty('paymentMethods');
  });
  it('the Idempotency-Key returns the same session (and the same attempt) instead of asking the customer twice', async () => {
    const m = await merchant();
    const h = { 'idempotency-key': 'mbway-order-1042' };
    const same = { customer: customerFor(freshPhone()) };
    const a = await mbway(m.api, same, h);
    const b = await mbway(m.api, same, h);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body.id).toBe(a.body.id);
    expect(Number((await t.db.one<{ n: string }>('SELECT COUNT(*) AS n FROM mbway_charges WHERE account_id = ?', m.accountId))!.n)).toBe(1);
  });
});

describe('the hosted checkout offers MB WAY next to the card', () => {
  it('shows both ways, the simulator numbers in test mode, and still the test cards', async () => {
    const m = await merchant();
    const s = (await m.api.post('/v1/payment-sessions', { amount: 4_999, currency: 'eur', paymentMethods: ['card', 'mbway'] })).body;
    expect(s).toMatchObject({ paymentMethods: ['card', 'mbway'], mbway: null, status: 'open' });
    const page = CheckoutPublicSchema.parse((await new Client(t.app).get(`/api/checkout/${s.id}`)).body);
    expect(page.paymentMethods).toEqual(['card', 'mbway']);
    expect(page.mbway).toBeNull();
    expect(page.mbwayTestNumbers?.map((n) => n.phone)).toEqual(MBWAY_TEST_NUMBERS.map((n) => n.phone));
    expect(page.testCards).not.toBeNull();
    expect(page.clientSecret).not.toBeNull(); // the card path is untouched
  });
  it('a card-only link has no MB WAY on its page and refuses the MB WAY endpoint', async () => {
    const m = await merchant();
    const s = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'eur' })).body;
    const page = CheckoutPublicSchema.parse((await new Client(t.app).get(`/api/checkout/${s.id}`)).body);
    expect(page.paymentMethods).toEqual(['card']);
    expect(page.mbwayTestNumbers).toBeNull();
    expect((await new Client(t.app).post(`/api/checkout/${s.id}/mbway`, hosted())).status).toBe(404);
  });
  it('an MB WAY-only link cannot be "paid" with a simulated card', async () => {
    const m = await merchant();
    const s = (await mbway(m.api)).body;
    expect((await new Client(t.app).post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'success' })).status).toBe(404);
  });
  it('one attempt can wait at a time: a second request while the customer is being asked is a 409', async () => {
    const m = await merchant();
    const s = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'eur', paymentMethods: ['mbway'] })).body;
    const page = new Client(t.app);
    expect((await page.post(`/api/checkout/${s.id}/mbway`, customerFor('910000003'))).status).toBe(200);
    const again = await page.post(`/api/checkout/${s.id}/mbway`, customerFor('910000003'));
    expect(again.status).toBe(409);
  });
  it('validates what the customer types with the same codes, requires an Origin, and treats malformed ids as unknown', async () => {
    const m = await merchant();
    const s = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'eur', paymentMethods: ['mbway'] })).body;
    const page = new Client(t.app);
    expect((await page.post(`/api/checkout/${s.id}/mbway`, hosted({ phone: '12345' }))).body.error.code).toBe('mbway_phone_invalid');
    expect((await page.post(`/api/checkout/${s.id}/mbway`, hosted({ taxId: '111111111' }))).body.error.code).toBe('mbway_tax_id_invalid');
    expect((await page.post(`/api/checkout/${s.id}/mbway`, hosted({ extra: 1 }))).status).toBe(400);
    expect((await new Client(t.app, { origin: 'https://evil.example' }).post(`/api/checkout/${s.id}/mbway`, hosted())).status).toBe(403);
    expect((await page.post('/api/checkout/not-an-id/mbway', hosted())).status).toBe(404);
  });
});

describe('MB WAY payments are not refundable through the API', () => {
  it('answers 409 payment_not_refundable, from the API and from the dashboard', async () => {
    const m = await merchant();
    const s = (await mbway(m.api)).body;
    await later(6);
    const api = await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, {});
    expect(api.status).toBe(409);
    expect(api.body.error.code).toBe('payment_not_refundable');
    expect(api.body.error.message).toMatch(/MB WAY/);
    const dash = await m.c.post(`/api/payments/${s.id}/refund`, {});
    expect(dash.status).toBe(409);
    expect(await paymentOf(s.id)).toMatchObject({ status: 'succeeded' });
  });
});

describe('abuse limits and account rules', () => {
  it('asks one phone number at most 3 times an hour, across merchants and links', async () => {
    const a = await merchant();
    const b = await merchant();
    const phone = '911111111';
    for (let i = 0; i < 3; i++) expect((await mbway(i % 2 ? b.api : a.api, { customer: customerFor(phone) })).status).toBe(201);
    const r = await mbway(a.api, { customer: customerFor(phone) });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe('rate_limited');
    expect(r.raw).not.toContain(phone);
    expect((await mbway(a.api, { customer: customerFor('911111112') })).status).toBe(201); // another phone is unaffected
  });
  it('asks at most 5 times on one link in an hour', async () => {
    const m = await merchant();
    const s = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'eur', paymentMethods: ['mbway'] })).body;
    const now = new Date().toISOString();
    for (let i = 0; i < 5; i++)
      await t.admin.run(
        `INSERT INTO mbway_charges (id, session_id, account_id, mode, provider, provider_ref, status, failure_code, amount, vat_amount, total_amount, vat_rate_bps,
                                    phone_masked, phone_hash, expires_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,'expired','mbway_expired',5000,1150,6150,2300,'+351 91•••••00',?,?,?,?)`,
        `mbw_history${i}`,
        s.id,
        m.accountId,
        'test',
        'sandbox',
        `sbx_mbw_history${i}`,
        `${'a'.repeat(63)}${i}`,
        now,
        now,
        now,
      );
    const r = await new Client(t.app).post(`/api/checkout/${s.id}/mbway`, hosted());
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe('rate_limited');
  });
  it('a blocked merchant can neither create MB WAY payments nor have its link paid', async () => {
    const m = await merchant();
    const s = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'eur', paymentMethods: ['mbway'] })).body;
    await tamper(t, "UPDATE accounts SET blocked_at = '2026-01-01T00:00:00.000Z', blocked_by = 'stf_test' WHERE id = ?", m.accountId);
    const created = await mbway(m.api);
    expect(created.status).toBe(403);
    expect(created.body.error.code).toBe('account_blocked');
    expect((await new Client(t.app).post(`/api/checkout/${s.id}/mbway`, hosted())).status).toBe(404);
  });
  it('live mode without MB WAY credentials is 503 payments_unavailable, creates nothing, and never uses the simulator', async () => {
    const m = await merchant('live');
    const before = Number(
      (await t.db.one<{ n: string }>('SELECT COUNT(*) AS n FROM checkout_sessions WHERE account_id = ?', m.accountId))!.n,
    );
    const r = await mbway(m.api);
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('payments_unavailable');
    expect(r.body.error.message).toMatch(/MB WAY/);
    const both = await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'eur', paymentMethods: ['card', 'mbway'] });
    expect(both.status).toBe(503);
    expect(
      Number((await t.db.one<{ n: string }>('SELECT COUNT(*) AS n FROM checkout_sessions WHERE account_id = ?', m.accountId))!.n),
    ).toBe(before);
    expect(Number((await t.db.one<{ n: string }>("SELECT COUNT(*) AS n FROM mbway_charges WHERE mode = 'live'"))!.n)).toBe(0);
  });
});

describe('what is (not) kept about the customer', () => {
  it('stores neither the NIF, the name nor the phone: only the masked phone and a keyed hash, and none of it reaches the audit trail', async () => {
    const m = await merchant();
    const s = (await mbway(m.api, { customer: { name: 'Zacarias Unicorn', phone: '913141516', taxId: '123456789' } })).body;
    await later(6);
    const dump = JSON.stringify([
      await t.db.all('SELECT * FROM mbway_charges WHERE session_id = ?', s.id),
      await t.db.all('SELECT * FROM checkout_sessions WHERE id = ?', s.id),
      await t.db.all('SELECT * FROM payments WHERE id = ?', s.id),
      await t.db.all('SELECT meta, ip FROM audit_log WHERE account_id = ?', m.accountId),
      await t.db.all('SELECT payload FROM webhook_events WHERE account_id = ?', m.accountId),
    ]);
    for (const secret of ['Zacarias', 'Unicorn', '913141516', '+351913141516', '123456789']) expect(dump, secret).not.toContain(secret);
    expect(dump).toContain('+351 91•••••16');
    const row = await t.db.one<{ phone_hash: string }>('SELECT phone_hash FROM mbway_charges WHERE session_id = ?', s.id);
    expect(row!.phone_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
