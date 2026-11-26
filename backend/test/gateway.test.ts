import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { loadEnv } from '../src/config/env.js';
import { maskKey } from '../src/lib/redact.js';
import { AppError } from '../src/lib/errors.js';
import { GatewayRegistry } from '../src/modules/gateway/registry.js';
import { SandboxGateway } from '../src/modules/gateway/sandbox.js';
import { StripeGateway, type StripeApi } from '../src/modules/gateway/stripe.js';
import { sweepExpired } from '../src/modules/checkout/service.js';
import { ApiClient, ORIGIN, STRIPE_ENV, approvedUser, createApiKey, makeApp, type TestCtx } from './helpers.js';
import { FakeStripe } from './fake-stripe.js';

const baseEnv = () => ({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://cashew_app:password-for-tests-only@127.0.0.1:5432/cashew',
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  PASSWORD_PEPPER: randomBytes(32).toString('base64url'),
});

describe('environment: Stripe credentials are validated at boot', () => {
  it('works without any Stripe variable, and treats empty values as "not set"', () => {
    expect(loadEnv(baseEnv() as NodeJS.ProcessEnv).stripe).toEqual({ test: {}, live: {} });
    const empty = loadEnv({ ...baseEnv(), ...Object.fromEntries(Object.keys(STRIPE_ENV).map((k) => [k, ''])) } as NodeJS.ProcessEnv);
    expect(empty.stripe.test.secretKey).toBeUndefined();
    expect(empty.stripe.live.secretKey).toBeUndefined();
  });

  it('accepts correctly prefixed credentials per mode', () => {
    const env = loadEnv({ ...baseEnv(), ...STRIPE_ENV } as NodeJS.ProcessEnv);
    expect(env.stripe.test).toEqual({
      secretKey: 'sk_test_unit0001',
      publishableKey: 'pk_test_unit0001',
      webhookSecret: 'whsec_unit_test_secret',
    });
    expect(env.stripe.live).toEqual({
      secretKey: 'sk_live_unit0001',
      publishableKey: 'pk_live_unit0001',
      webhookSecret: 'whsec_unit_live_secret',
    });
  });

  it('refuses to boot when a TEST variable holds a live credential or the other way round, or the prefix is wrong', () => {
    const swapped: Record<string, string> = {
      STRIPE_TEST_SECRET_KEY: 'sk_live_unit0001',
      STRIPE_TEST_PUBLISHABLE_KEY: 'pk_live_unit0001',
      STRIPE_LIVE_SECRET_KEY: 'sk_test_unit0001',
      STRIPE_LIVE_PUBLISHABLE_KEY: 'pk_test_unit0001',
    };
    for (const [name, bad] of [
      ...Object.entries(swapped),
      ['STRIPE_TEST_SECRET_KEY', 'pk_test_unit0001'], // a publishable key where a secret one belongs
      ['STRIPE_TEST_PUBLISHABLE_KEY', 'sk_test_unit0001'],
      ['STRIPE_LIVE_SECRET_KEY', 'rk_live_unit00001'],
      ['STRIPE_TEST_SECRET_KEY', 'sk_test_ab'], // too short to be a key
      ['STRIPE_TEST_WEBHOOK_SECRET', 'sk_test_unit0001'],
      ['STRIPE_LIVE_WEBHOOK_SECRET', 'we_unit_live_secret'],
    ] as const) {
      let msg = '';
      try {
        loadEnv({ ...baseEnv(), ...STRIPE_ENV, [name]: bad } as NodeJS.ProcessEnv);
      } catch (e) {
        msg = (e as Error).message;
      }
      expect(msg, `${name}=${bad}`).toContain(name);
      expect(msg, 'the message must not echo the credential').not.toContain(bad);
    }
  });

  it('refuses a half-configured mode (secret without publishable key or vice versa)', () => {
    expect(() => loadEnv({ ...baseEnv(), STRIPE_TEST_SECRET_KEY: 'sk_test_unit0001' } as NodeJS.ProcessEnv)).toThrow(/both/);
    expect(() => loadEnv({ ...baseEnv(), STRIPE_LIVE_PUBLISHABLE_KEY: 'pk_live_unit0001' } as NodeJS.ProcessEnv)).toThrow(/both/);
  });

  it('masks credentials for logs', () => {
    expect(maskKey('sk_live_abcdefgh1234')).toBe('sk_live_…1234');
    expect(maskKey('whsec_abcdefgh1234')).toBe('whsec_…1234');
    expect(maskKey(undefined)).toBe('(not set)');
    expect(maskKey('sk_test_abcdefgh1234')).not.toContain('abcdefgh');
  });
});

describe('gateway registry', () => {
  const envOf = (extra: Record<string, string> = {}) => loadEnv({ ...baseEnv(), ...extra } as NodeJS.ProcessEnv);

  it('without Stripe keys: test mode uses the sandbox, live mode answers 503 and never falls back', () => {
    const r = GatewayRegistry.fromEnv(envOf());
    expect(r.forMode('test').name).toBe('sandbox');
    expect(r.stripe('test')).toBeNull();
    expect(r.stripe('live')).toBeNull();
    for (const call of [
      () => r.forMode('live'),
      () => r.byName('stripe', 'live'),
      () => r.byName('stripe', 'test'),
      () => r.byName('sandbox', 'live'),
    ]) {
      try {
        call();
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(AppError);
        expect((e as AppError).code).toBe('payments_unavailable');
        expect((e as AppError).status).toBe(503);
      }
    }
    expect(r.describe()).toEqual({ test: 'sandbox', live: null });
  });

  it('with Stripe keys: each mode gets its OWN credentials (test never gets the live key and vice versa)', () => {
    const used: string[] = [];
    const r = GatewayRegistry.fromEnv(envOf({ ...STRIPE_ENV }), (key) => {
      used.push(key);
      return new FakeStripe();
    });
    expect(used).toEqual(['sk_test_unit0001', 'sk_live_unit0001']);
    expect(r.forMode('test')).toMatchObject({ name: 'stripe', mode: 'test', publishableKey: 'pk_test_unit0001', webhookConfigured: true });
    expect(r.forMode('live')).toMatchObject({ name: 'stripe', mode: 'live', publishableKey: 'pk_live_unit0001' });
    expect(JSON.stringify(r.forMode('live'))).not.toContain('sk_live_unit0001'); // the secret key is not reachable from the gateway's public surface
    expect(r.byName('sandbox', 'test').name).toBe('sandbox');
  });

  it('only live keys configured: test mode still runs on the sandbox, live uses Stripe', () => {
    const r = GatewayRegistry.fromEnv(
      envOf({ STRIPE_LIVE_SECRET_KEY: 'sk_live_unit0001', STRIPE_LIVE_PUBLISHABLE_KEY: 'pk_live_unit0001' }),
      () => new FakeStripe(),
    );
    expect(r.forMode('test').name).toBe('sandbox');
    expect(r.forMode('live').name).toBe('stripe');
  });
});

describe('StripeGateway and SandboxGateway', () => {
  it('passes the PaymentIntent parameters Stripe expects and derives the idempotency key from our payment id', async () => {
    const fake = new FakeStripe();
    const gw = new StripeGateway('test', { secretKey: 'sk_test_unit0001', publishableKey: 'pk_test_unit0001' }, () => fake);
    const input = {
      paymentId: 'pay_abc',
      accountId: 'acct_1',
      mode: 'test' as const,
      amount: 1_234,
      currency: 'EUR' as const,
      description: 'Order 7',
      metadata: { order: '7', ['x'.repeat(40)]: 'long' },
    };
    const a = await gw.createIntent(input);
    const b = await gw.createIntent(input); // a retry
    expect(a).toEqual(b);
    const call = fake.created[0]!;
    expect(call.options).toEqual({ idempotencyKey: 'cashew_pi_pay_abc' });
    expect(call.params).toMatchObject({ amount: 1_234, currency: 'eur', description: 'Order 7' });
    expect(call.params).not.toHaveProperty('payment_method_types');
    expect(call.params.metadata).toMatchObject({
      cashew_payment_id: 'pay_abc',
      cashew_account_id: 'acct_1',
      cashew_mode: 'test',
      m_order: '7',
    });
    expect(Object.keys(call.params.metadata).every((k) => k.length <= 40)).toBe(true);
    expect(call.params).not.toHaveProperty('receipt_email'); // no customer e-mail is sent to Stripe
  });

  it('merchant metadata can never override ours', async () => {
    const fake = new FakeStripe();
    const gw = new StripeGateway('live', { secretKey: 'sk_live_unit0001', publishableKey: 'pk_live_unit0001' }, () => fake);
    await gw.createIntent({
      paymentId: 'pay_1',
      accountId: 'acct_1',
      mode: 'live',
      amount: 100,
      currency: 'USD',
      description: null,
      metadata: { cashew_mode: 'test', ['payment_id']: 'x' },
    });
    expect(fake.created[0]!.params.metadata).toMatchObject({ cashew_mode: 'live', m_cashew_mode: 'test', m_payment_id: 'x' });
  });

  it('translates provider failures without leaking their message', async () => {
    const fake = new FakeStripe();
    const gw = new StripeGateway('test', { secretKey: 'sk_test_unit0001', publishableKey: 'pk_test_unit0001' }, () => fake);
    const input = {
      paymentId: 'pay_1',
      accountId: 'a',
      mode: 'test' as const,
      amount: 100,
      currency: 'USD' as const,
      description: null,
      metadata: {},
    };
    fake.failCreate = 'unavailable';
    await expect(gw.createIntent(input)).rejects.toMatchObject({
      kind: 'unavailable',
      message: 'Payment provider error',
      detail: 'StripeAPIError',
    });
    fake.failCreate = 'rejected';
    const e = await gw.createIntent(input).catch((x) => x as Error);
    expect(e).toMatchObject({ kind: 'rejected', detail: 'StripeInvalidRequestError:resource_missing' });
    expect(JSON.stringify(e)).not.toContain('sk_test_LEAK');
    expect((e as Error).message).not.toContain('LEAK');
  });

  it('is built with the SDK defaults we rely on: no pinned apiVersion, retries, timeout, appInfo', async () => {
    const { defaultStripeFactory } = await import('../src/modules/gateway/stripe.js');
    const client = defaultStripeFactory('sk_test_unit0001') as unknown as {
      getApiField(n: string): unknown;
      _appInfo?: { name?: string };
      _api?: unknown;
    };
    expect(client.getApiField('version')).not.toBe(''); // SDK default version is used…
    const { default: Stripe } = await import('stripe');
    const pinned = new Stripe('sk_test_unit0001', { maxNetworkRetries: 2, timeout: 15_000, appInfo: { name: 'Cash.ew' } }) as unknown as {
      getApiField(n: string): unknown;
    };
    expect(client.getApiField('version')).toBe(pinned.getApiField('version')); // …i.e. identical to a client constructed without apiVersion
    expect(client._appInfo?.name).toBe('Cash.ew');
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../src/modules/gateway/stripe.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/apiVersion/);
    expect(src).toMatch(/maxNetworkRetries: 2/);
    expect(src).toMatch(/timeout: 15_000/);
  });

  it('the sandbox gateway needs no network, has no webhooks and invents its own references', async () => {
    const sb = new SandboxGateway();
    const i = await sb.createIntent({
      paymentId: 'p',
      accountId: 'a',
      mode: 'test',
      amount: 100,
      currency: 'USD',
      description: null,
      metadata: {},
    });
    expect(i.providerRef).toMatch(/^sbx_/);
    expect(await sb.retrieveClientSecret(i.providerRef)).toBe(i.clientSecret);
    expect(await sb.cancel(i.providerRef)).toBe('canceled');
    expect(await sb.refund({ amount: 50 })).toMatchObject({ amount: 50, status: 'succeeded' });
    expect(() => sb.verifyWebhook(Buffer.from('{}'), 'sig')).toThrow();
  });
});

describe('payment sessions through Stripe (fake client)', () => {
  let t: TestCtx;
  let fake: FakeStripe;
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  beforeAll(async () => {
    fake = new FakeStripe();
    t = await makeApp({ ...STRIPE_ENV }, { stripe: fake });
    (t.app.ctx as { log: unknown }).log = log;
  });
  afterAll(async () => {
    await t.app.close();
  });
  async function merchant(mode: 'test' | 'live' = 'test') {
    const u = await approvedUser(t);
    return { ...u, api: new ApiClient(t.app, await createApiKey(u.c, mode)), accountId: u.session.account.id as string };
  }
  const create = (api: ApiClient, over: Record<string, unknown> = {}) =>
    api.post('/v1/payment-sessions', { amount: 5_000, currency: 'usd', ...over });
  /** What the webhook does on success, without going through it: the payment row (same id as the session) is created and the session completed. */
  const bookPayment = async (sessionId: string, status: 'succeeded' | 'failed', fee = 0, net = 0) => {
    const sx = (await t.db.one<{ account_id: string; mode: string; amount: number; currency: string }>(
      'SELECT account_id, mode, amount, currency FROM checkout_sessions WHERE id = ?',
      sessionId,
    ))!;
    await t.db.run(
      "INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, created_at) VALUES (?,?,?,?,?,?,?,?,'card',?)",
      sessionId,
      sx.account_id,
      sx.mode,
      sx.amount,
      sx.currency,
      fee,
      net,
      status,
      new Date().toISOString(),
    );
    await t.db.run("UPDATE checkout_sessions SET status = 'completed' WHERE id = ?", sessionId);
  };

  it('creates the PaymentIntent, returns the Payment Element credentials while the link is open, and keeps no secret', async () => {
    const m = await merchant();
    const r = await create(m.api, { metadata: { order: '1' }, description: 'Hat' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ mode: 'test', status: 'open' });
    for (const leaked of ['gateway', 'clientSecret', 'publishableKey']) expect(r.body).not.toHaveProperty(leaked);
    const ref = (await t.db.one<{ provider: string; provider_ref: string }>(
      'SELECT provider, provider_ref FROM checkout_sessions WHERE id = ?',
      r.body.id,
    ))!;
    expect(ref.provider).toBe('stripe');
    expect(ref.provider_ref).toMatch(/^pi_fake_/);
    const call = fake.created.find((c) => c.options.idempotencyKey === `cashew_pi_${r.body.id}`)!;
    expect(call.params.metadata).toMatchObject({
      cashew_payment_id: r.body.id,
      cashew_account_id: m.accountId,
      cashew_mode: 'test',
      m_order: '1',
    });
    // the client secret is fetched from Stripe on demand, never stored
    const dump = JSON.stringify([
      await t.db.all('SELECT * FROM checkout_sessions'),
      await t.db.all('SELECT * FROM payments'),
      await t.db.all('SELECT * FROM audit_log'),
      await t.db.all('SELECT * FROM idempotency_keys'),
    ]);
    expect(dump).not.toContain('_secret_');
    // only Cash.ew's own hosted checkout receives the processor credentials (fetched on demand), the merchant API never does
    const before = fake.retrieved.length;
    const again = (await m.api.get(`/v1/payment-sessions/${r.body.id}`)).body;
    expect(again).toEqual(r.body);
    expect(fake.retrieved.length).toBe(before);
    const pub = (await new ApiClient(t.app, null).get(`/api/checkout/${r.body.id}`)).body;
    expect(pub).toMatchObject({ gateway: 'stripe', publishableKey: 'pk_test_unit0001', clientSecret: expect.stringMatching(/_secret_/) });
    expect(fake.retrieved.length).toBe(before + 1);
  });

  it('a Stripe failure becomes a clean 502, the session row is removed and nothing from Stripe is forwarded or logged', async () => {
    const m = await merchant();
    const before = (await t.db.all('SELECT 1 FROM checkout_sessions WHERE account_id = ?', m.accountId)).length;
    fake.failCreate = 'unavailable';
    const r = await create(m.api);
    fake.failCreate = null;
    expect(r.status).toBe(502);
    expect(r.body.error).toMatchObject({ code: 'processor_unavailable' });
    expect(r.raw).not.toMatch(/LEAK|4242|sk_|StripeAPIError/);
    expect(await t.db.all('SELECT 1 FROM checkout_sessions WHERE account_id = ?', m.accountId)).toHaveLength(before);
    expect(JSON.stringify(log.error.mock.calls)).not.toMatch(/LEAK|4242|sk_test_/);
    expect(JSON.stringify(log.error.mock.calls)).toContain('StripeAPIError');
    // an idempotency key is released after a failure, so the retry works
    const key = { 'idempotency-key': 'retry-me' };
    fake.failCreate = 'unavailable';
    expect((await m.api.post('/v1/payment-sessions', { amount: 5_000, currency: 'usd' }, key)).status).toBe(502);
    fake.failCreate = null;
    expect((await m.api.post('/v1/payment-sessions', { amount: 5_000, currency: 'usd' }, key)).status).toBe(201);
  });

  it('live keys use the live gateway and live data never mixes with test data', async () => {
    const m = await merchant('live');
    const testApi = new ApiClient(t.app, await createApiKey(m.c, 'test'));
    const live = await create(m.api);
    expect(live.status, JSON.stringify(live.body)).toBe(201);
    expect(live.body).toMatchObject({ mode: 'live' });
    const livePub = (await new ApiClient(t.app, null).get(`/api/checkout/${live.body.id}`)).body;
    expect(livePub).toMatchObject({ mode: 'live', gateway: 'stripe', publishableKey: 'pk_live_unit0001' });
    const test = await create(testApi);
    expect(test.body).toMatchObject({ mode: 'test' });
    expect((await new ApiClient(t.app, null).get(`/api/checkout/${test.body.id}`)).body).toMatchObject({
      publishableKey: 'pk_test_unit0001',
    });
    expect((await testApi.get(`/v1/payment-sessions/${live.body.id}`)).status).toBe(404);
    expect((await m.api.get(`/v1/payment-sessions/${test.body.id}`)).status).toBe(404);
    expect((await testApi.post(`/v1/payment-sessions/${live.body.id}/refunds`, {})).status).toBe(404);
    expect((await testApi.get('/v1/payment-sessions')).body.data.map((s: { id: string }) => s.id)).toEqual([test.body.id]);
    expect((await m.api.get('/v1/payment-sessions')).body.data.map((s: { id: string }) => s.id)).toEqual([live.body.id]);
    expect((await t.db.one<{ mode: string }>('SELECT mode FROM checkout_sessions WHERE id = ?', live.body.id))!.mode).toBe('live');
    // the dashboard can create live links too once KYC + verified e-mail are in place
    const dash = await m.c.post('/api/payment-sessions', { mode: 'live', amount: 1_000, currency: 'eur' });
    expect(dash.status).toBe(201);
    expect(dash.body).toMatchObject({ mode: 'live', currency: 'EUR' });
    expect(dash.body).not.toHaveProperty('publishableKey');
  });

  it('sandbox-confirm refuses Stripe sessions (a Stripe payment is only ever completed by Stripe)', async () => {
    const m = await merchant();
    const s = (await create(m.api)).body;
    const r = await new ApiClient(t.app, null).post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN });
    expect(r.status).toBe(404);
    expect((await t.db.one<{ status: string }>('SELECT status FROM checkout_sessions WHERE id = ?', s.id))!.status).toBe('open');
    expect(await t.db.all('SELECT 1 FROM payments WHERE id = ?', s.id)).toHaveLength(0);
  });

  it('refunds go to Stripe with a deterministic idempotency key; provider failures change nothing locally', async () => {
    const m = await merchant();
    const s = (await create(m.api, { amount: 10_000 })).body;
    const ref = (await t.db.one<{ provider_ref: string }>('SELECT provider_ref FROM checkout_sessions WHERE id = ?', s.id))!.provider_ref;
    expect((await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, {})).status).toBe(409); // not paid yet
    expect(fake.refundsCreated).toHaveLength(0);
    // paid (as the webhook would book it)
    await bookPayment(s.id, 'succeeded', 320, 9_680);
    await t.db.run(
      "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?, 'test', 'USD', 10000, 'payment', ?, ?, ?)",
      m.accountId,
      s.id,
      new Date().toISOString(),
      new Date().toISOString(),
    );
    fake.failRefund = 'rejected';
    expect((await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, { amount: 1_000 })).body.error.code).toBe('payment_not_refundable');
    fake.failRefund = 'unavailable';
    const down = await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, { amount: 1_000 });
    expect(down.status).toBe(502);
    expect(down.body.error.code).toBe('processor_unavailable');
    expect(down.raw).not.toMatch(/LEAK|sk_/);
    fake.failRefund = null;
    expect(await t.db.all("SELECT 1 FROM ledger_entries WHERE ref_id = ? AND type = 'refund'", s.id)).toHaveLength(0);
    const ok = await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, { amount: 1_000 });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ id: expect.stringMatching(/^ref_[A-Za-z0-9_-]{22}$/), amount: 1_000, status: 'succeeded' }); // our id, never the processor's
    expect(ok.body.id).not.toMatch(/^re_/);
    expect(fake.refundsCreated[0]).toEqual({
      params: { payment_intent: ref, amount: 1_000, metadata: { cashew_payment_id: s.id } },
      options: { idempotencyKey: `cashew_refund_${s.id}_0_1000` },
    });
    await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, { amount: 500 });
    expect(fake.refundsCreated[1]!.options.idempotencyKey).toBe(`cashew_refund_${s.id}_1000_500`);
  });

  it('dashboard refunds of LIVE card payments need a recent password confirmation', async () => {
    const m = await merchant('live');
    const s = (await create(m.api)).body;
    await bookPayment(s.id, 'succeeded', 175, 4_825);
    await t.db.run(
      "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?, 'live', 'USD', 5000, 'payment', ?, ?, ?)",
      m.accountId,
      s.id,
      new Date().toISOString(),
      new Date().toISOString(),
    );
    await t.db.run(
      'UPDATE sessions SET reauth_at = ? WHERE user_id = ?',
      new Date(Date.now() - 3_600_000).toISOString(),
      m.session.user.id,
    );
    const stale = await m.c.post(`/api/payments/${s.id}/refund`);
    expect(stale.status).toBe(403);
    expect(stale.body.error.code).toBe('recent_auth_required');
    expect(fake.refundsCreated.filter((r) => r.params.metadata.cashew_payment_id === s.id)).toHaveLength(0);
    await m.c.post('/api/auth/reauth', { password: 'correct-horse-battery-staple-42' });
    expect((await m.c.post(`/api/payments/${s.id}/refund`)).status).toBe(200);
  });

  it('expiry: the sweeper cancels the PaymentIntent and expires the session (no payment); a payment made in the meantime is left to its webhook', async () => {
    const m = await merchant();
    const [a, b, c] = [(await create(m.api)).body, (await create(m.api)).body, (await create(m.api)).body];
    const refOf = async (id: string) =>
      (await t.db.one<{ provider_ref: string }>('SELECT provider_ref FROM checkout_sessions WHERE id = ?', id))!.provider_ref;
    const past = new Date(Date.now() - 1_000).toISOString();
    for (const s of [a, b]) await t.db.run('UPDATE checkout_sessions SET expires_at = ? WHERE id = ?', past, s.id);
    expect(await sweepExpired(t.app.ctx)).toBe(2);
    expect(fake.cancelled).toEqual(expect.arrayContaining([await refOf(a.id), await refOf(b.id)]));
    expect(fake.cancelled).not.toContain(await refOf(c.id));
    expect(await t.db.one('SELECT status FROM checkout_sessions WHERE id = ?', a.id)).toMatchObject({ status: 'expired' });
    expect(await t.db.all('SELECT 1 FROM payments WHERE id IN (?, ?, ?)', a.id, b.id, c.id)).toHaveLength(0); // expiry never creates a payment
    expect((await t.db.one<{ status: string }>('SELECT status FROM checkout_sessions WHERE id = ?', c.id))!.status).toBe('open');
    expect(await sweepExpired(t.app.ctx)).toBe(0); // idempotent
    // Stripe refuses to cancel because it was already paid → stays open until the webhook books it
    const d = (await create(m.api)).body;
    await t.db.run('UPDATE checkout_sessions SET expires_at = ? WHERE id = ?', past, d.id);
    fake.cancelFails = 'succeeded';
    await sweepExpired(t.app.ctx);
    fake.cancelFails = null;
    expect((await t.db.one<{ status: string }>('SELECT status FROM checkout_sessions WHERE id = ?', d.id))!.status).toBe('open');
    // old idempotency keys and webhook events are trimmed by the same sweep
    await t.db.run(
      "INSERT INTO provider_events (id, provider, type, received_at) VALUES ('evt_old', 'stripe', 'x', ?)",
      new Date(Date.now() - 40 * 86_400_000).toISOString(),
    );
    await sweepExpired(t.app.ctx);
    expect(await t.db.all("SELECT 1 FROM provider_events WHERE id = 'evt_old'")).toHaveLength(0);
  });

  it('secrets stay out of every response, audit row and log line', async () => {
    const m = await merchant();
    const r = await create(m.api);
    const everything = JSON.stringify([
      r.body,
      await t.db.all('SELECT * FROM audit_log'),
      log.info.mock.calls,
      log.warn.mock.calls,
      log.error.mock.calls,
    ]);
    for (const secret of [...Object.values(STRIPE_ENV).filter((v) => !v.startsWith('pk_')), m.api.secret!])
      expect(everything).not.toContain(secret);
    // payment audit events carry ids and amounts only: no personal data, no secrets (sign-up events are out of scope here)
    expect(JSON.stringify(await t.db.all("SELECT meta FROM audit_log WHERE type LIKE 'payment%'"))).not.toMatch(
      /customerEmail|email|clientSecret/i,
    );
  });
});

// keep a reference so the import is used by type-checking even if the suite above changes
export type { StripeApi };
