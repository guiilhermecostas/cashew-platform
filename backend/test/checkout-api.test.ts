import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PaymentSessionSchema, RefundSchema, CheckoutPublicSchema, TEST_CARDS } from '@cashew/shared';
import { encryptField, sha256 } from '../src/lib/crypto.js';
import { SESSION_TTL_MS } from '../src/modules/checkout/service.js';
import { ApiClient, ORIGIN, approveKyc, approvedUser, createApiKey, makeApp, signedUp, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

/** A fresh account with a test key; `api` is the merchant's server. */
async function merchant(mode: 'test' | 'live' = 'test') {
  const u = await approvedUser(t);
  const secret = await createApiKey(u.c, mode);
  return { ...u, secret, api: new ApiClient(t.app, secret), accountId: u.session.account.id as string };
}
const create = (api: ApiClient, over: Record<string, unknown> = {}, h?: Record<string, string>) =>
  api.post('/v1/payment-sessions', { amount: 10_000, currency: 'usd', ...over }, h);
const stripEnvelope = (b: { error: { requestId?: string } }) => ({ ...b, error: { ...b.error, requestId: undefined } });

describe('API-key authentication', () => {
  it('answers every failure identically: missing, malformed, unknown, revoked, wrong scheme', async () => {
    const m = await merchant();
    const keyId = (await m.c.get('/api/developers/keys')).body.data[0].id as string;
    await m.c.del(`/api/developers/keys/${keyId}`); // revoke
    const unknownButWellFormed = `sk_test_${'A'.repeat(43)}`;
    const cases: Record<string, string>[] = [
      {},
      { authorization: '' },
      { authorization: 'Bearer' },
      { authorization: 'Bearer ' },
      { authorization: `Basic ${m.secret}` },
      { authorization: `bearer ${m.secret}` },
      { authorization: `Bearer ${m.secret} ` },
      { authorization: `Bearer ${m.secret}x` },
      { authorization: `Bearer ${m.secret.slice(0, 20)}` },
      { authorization: `Bearer sk_prod_${'A'.repeat(43)}` },
      { authorization: `Bearer ${unknownButWellFormed}` },
      { authorization: `Bearer ${m.secret}` }, // revoked
    ];
    const bodies = [];
    for (const h of cases) {
      const r = await new ApiClient(t.app, null).get('/v1/balance', h);
      expect(r.status, JSON.stringify(h)).toBe(401);
      expect(r.body.error).toMatchObject({ code: 'invalid_api_key', message: 'Invalid API key.' });
      expect(r.headers['www-authenticate']).toContain('Bearer');
      bodies.push(stripEnvelope(r.body));
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
  });

  it('rejects a key sent in the query string, even next to a valid header', async () => {
    const m = await merchant();
    expect((await m.api.get('/v1/balance')).status).toBe(200);
    for (const qs of [
      `?api_key=${m.secret}`,
      `?key=${encodeURIComponent(m.secret)}`,
      `?x=1&token=${m.secret}`,
      `?${m.secret.slice(0, 12)}=1`,
    ]) {
      const r = await m.api.get(`/v1/balance${qs}`);
      expect(r.status, qs).toBe(401);
      expect(r.body.error.code).toBe('invalid_api_key');
    }
    expect((await new ApiClient(t.app, null).get(`/v1/balance?api_key=${m.secret}`)).status).toBe(401);
  });

  it('ignores the dashboard session cookie on /v1', async () => {
    const u = await approvedUser(t);
    const r = await t.app.inject({ method: 'GET', url: '/v1/balance', headers: { cookie: u.c.cookie! } });
    expect(r.statusCode).toBe(401);
    expect(JSON.parse(r.body).error.code).toBe('invalid_api_key');
  });

  it('checks KYC for live keys on every request, not only when the key was created', async () => {
    const m = await merchant('live');
    expect((await m.api.get('/v1/balance')).status).toBe(200);
    await t.db.run("UPDATE accounts SET kyc_status = 'rejected' WHERE id = ?", m.accountId);
    const r = await m.api.get('/v1/balance');
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('kyc_required');
    await approveKyc(t, m.accountId);
    expect((await m.api.get('/v1/balance')).status).toBe(200);
  });

  it('a key whose stored mode differs from its prefix is refused', async () => {
    const m = await merchant();
    await t.db.run("UPDATE api_keys SET mode = 'live' WHERE key_hash = ?", sha256(m.secret));
    expect((await m.api.get('/v1/balance')).status).toBe(401);
  });

  it('records last_used_at (throttled), sets no-store and sends no CORS headers', async () => {
    const m = await merchant();
    const row = async () =>
      (await t.db.one<{ last_used_at: string | null }>('SELECT last_used_at FROM api_keys WHERE key_hash = ?', sha256(m.secret)))!
        .last_used_at;
    expect(await row()).toBeNull();
    const r = await m.api.get('/v1/balance');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
    const first = await row();
    expect(first).toBeTruthy();
    await m.api.get('/v1/balance');
    expect(await row()).toBe(first); // within the throttle window: no write
    const pre = await t.app.inject({
      method: 'OPTIONS',
      url: '/v1/payment-sessions',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    });
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('unknown /v1 paths are JSON 404s (never the web app)', async () => {
    const m = await merchant();
    const r = await m.api.get('/v1/nope');
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe('not_found');
  });
});

describe('creating payment sessions', () => {
  it('creates a session in USD and EUR, currency case-insensitive, and returns the documented shape', async () => {
    const m = await merchant();
    for (const [input, out] of [
      ['usd', 'USD'],
      ['EUR', 'EUR'],
      [' Eur ', 'EUR'],
      ['Usd', 'USD'],
    ] as const) {
      const r = await create(m.api, {
        currency: input,
        description: 'Order 42',
        customerEmail: 'Buyer@Example.com',
        metadata: { order: '42' },
        returnUrl: 'https://shop.example/thanks',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const s = PaymentSessionSchema.parse(r.body);
      expect(s).toMatchObject({
        object: 'payment_session',
        mode: 'test',
        amount: 10_000,
        currency: out,
        status: 'open',
        description: 'Order 42',
        customerEmail: 'buyer@example.com',
        metadata: { order: '42' },
      });
      expect(s.checkoutUrl).toBe(`${ORIGIN}/pay/${s.id}`);
      for (const leaked of ['gateway', 'clientSecret', 'publishableKey']) expect(r.body).not.toHaveProperty(leaked); // processor details never reach the merchant
      expect(Date.parse(s.expiresAt) - Date.parse(s.createdAt)).toBe(SESSION_TTL_MS);
    }
  });

  it('stores an open checkout session (NOT a payment) scoped to the key (account, mode); no payment row, no fee, no ledger', async () => {
    const m = await merchant();
    const s = (await create(m.api, { amount: 2_500, currency: 'eur' })).body;
    const row = (await t.db.one<Record<string, unknown>>('SELECT * FROM checkout_sessions WHERE id = ?', s.id))!;
    expect(row).toMatchObject({
      account_id: m.accountId,
      mode: 'test',
      amount: 2_500,
      currency: 'EUR',
      status: 'open',
      provider: 'sandbox',
    });
    expect(row.provider_ref).toBeTruthy();
    expect(await t.db.all('SELECT 1 FROM payments WHERE id = ?', s.id)).toHaveLength(0); // a link nobody paid is not a payment
    expect(await t.db.all('SELECT 1 FROM ledger_entries WHERE ref_id = ?', s.id)).toHaveLength(0);
    // the dashboard's payments do not list it, and it is not addressable as a payment
    expect((await m.c.get('/api/payments')).body.data.find((p: { id: string }) => p.id === s.id)).toBeUndefined();
    expect((await m.c.get(`/api/payments/${s.id}`)).status).toBe(404);
  });

  it('accepts the minimum and maximum amount and nothing outside', async () => {
    const m = await merchant();
    expect((await create(m.api, { amount: 50 })).status).toBe(201);
    expect((await create(m.api, { amount: 99_999_999 })).status).toBe(201);
    for (const amount of [49, 0, -100, 100_000_000, 12.5, '1000', null, NaN]) {
      const r = await create(m.api, { amount });
      expect(r.status, String(amount)).toBe(400);
      expect(r.body.error.code).toBe('validation_error');
    }
    expect((await m.api.post('/v1/payment-sessions', { currency: 'usd' })).status).toBe(400);
  });

  it('rejects unsupported currencies with a clear message', async () => {
    const m = await merchant();
    for (const currency of ['gbp', 'GBP', 'jpy', '', 'usdd', 'U$D', 5, null]) {
      const r = await create(m.api, { currency });
      expect(r.status, String(currency)).toBe(400);
    }
    const r = await create(m.api, { currency: 'gbp' });
    expect(r.body.error.fields.currency).toMatch(/usd.*eur/i);
  });

  it('rejects unknown fields (mass assignment) and card data', async () => {
    const m = await merchant();
    for (const extra of [
      { mode: 'live' },
      { status: 'succeeded' },
      { accountId: 'acct_x' },
      { fee: 0 },
      { provider: 'stripe' },
      { id: 'pay_x' },
      { card: { number: '4242424242424242' } },
      { cardNumber: '4242424242424242' },
    ])
      expect((await create(m.api, extra)).status, JSON.stringify(extra)).toBe(400);
    expect(await t.db.all('SELECT 1 FROM checkout_sessions WHERE account_id = ?', m.accountId)).toHaveLength(0);
  });

  it('validates returnUrl, metadata, description and customer email', async () => {
    const m = await merchant();
    const bad: Record<string, unknown>[] = [
      { returnUrl: 'http://shop.example/thanks' },
      { returnUrl: 'javascript:alert(1)' },
      { returnUrl: 'ftp://shop.example' },
      { returnUrl: 'not a url' },
      { returnUrl: `https://shop.example/${'a'.repeat(2100)}` },
      { metadata: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, 'v'])) },
      { metadata: { 'bad key': 'v' } },
      { metadata: { k: 'x'.repeat(201) } },
      { metadata: { ['k'.repeat(41)]: 'v' } },
      { metadata: { k: 5 } },
      { metadata: [] },
      { description: 'x'.repeat(201) },
      { customerEmail: 'nope' },
    ];
    for (const extra of bad) expect((await create(m.api, extra)).status, JSON.stringify(extra).slice(0, 60)).toBe(400);
    expect((await create(m.api, { returnUrl: 'http://localhost:3000/done' })).status).toBe(201);
    expect((await create(m.api, { returnUrl: 'https://shop.example/thanks?o=1' })).status).toBe(201);
    expect((await create(m.api, { metadata: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${i}`, 'v'])) })).status).toBe(201);
  });
});

describe('idempotency', () => {
  it('replays the first response for the same key and body, without creating a second payment', async () => {
    const m = await merchant();
    const a = await create(m.api, { amount: 4_200 }, { 'idempotency-key': 'order-1001' });
    const b = await create(m.api, { amount: 4_200, currency: 'USD' }, { 'idempotency-key': 'order-1001' }); // same request, currency spelled differently
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(a.headers['idempotent-replayed']).toBeUndefined();
    expect(b.body.id).toBe(a.body.id);
    expect(b.body).toEqual(a.body); // same session, nothing processor-specific in it
    expect(await t.db.all('SELECT 1 FROM checkout_sessions WHERE account_id = ?', m.accountId)).toHaveLength(1);
    expect(JSON.stringify(await t.db.all('SELECT * FROM idempotency_keys'))).not.toMatch(/_secret_|clientSecret/); // no secrets are stored there
  });

  it('a replay rebuilds the CURRENT session (open → succeeded) and never charges or books twice', async () => {
    const m = await merchant();
    const a = await create(m.api, { amount: 4_200 }, { 'idempotency-key': 'order-2002' });
    expect(a.body.status).toBe('open');
    await new ApiClient(t.app, null).post(`/api/checkout/${a.body.id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN });
    const b = await create(m.api, { amount: 4_200 }, { 'idempotency-key': 'order-2002' });
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toMatchObject({ id: a.body.id, status: 'succeeded' });
    expect(await t.db.all('SELECT 1 FROM payments WHERE id = ?', a.body.id)).toHaveLength(1);
    expect(await t.db.all('SELECT 1 FROM ledger_entries WHERE ref_id = ?', a.body.id)).toHaveLength(2);
  });

  it('answers 409 idempotency_conflict when the key is reused with a different body', async () => {
    const m = await merchant();
    await create(m.api, { amount: 1_000 }, { 'idempotency-key': 'k1' });
    const r = await create(m.api, { amount: 1_001 }, { 'idempotency-key': 'k1' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('idempotency_conflict');
    expect(await t.db.all('SELECT 1 FROM checkout_sessions WHERE account_id = ?', m.accountId)).toHaveLength(1);
  });

  it('is scoped per account and per mode; without a key every call creates a new session', async () => {
    const a = await merchant(),
      b = await merchant();
    const x = await create(a.api, {}, { 'idempotency-key': 'same' });
    const y = await create(b.api, {}, { 'idempotency-key': 'same' });
    expect(x.body.id).not.toBe(y.body.id);
    const n1 = await create(a.api),
      n2 = await create(a.api);
    expect(n1.body.id).not.toBe(n2.body.id);
    // same account, same key and body but a LIVE key: never a replay of the test response
    const live = new ApiClient(t.app, await createApiKey(a.c, 'live'));
    const r = await create(live, {}, { 'idempotency-key': 'same' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('idempotency_conflict');
  });

  it('validates the key format and expires entries after 24 hours', async () => {
    const m = await merchant();
    for (const key of ['', 'a'.repeat(65), 'has space', 'semi;colon', 'ünï']) {
      const r = await create(m.api, {}, { 'idempotency-key': key });
      expect(r.status, key).toBe(400);
    }
    expect((await create(m.api, {}, { 'idempotency-key': 'a'.repeat(64) })).status).toBe(201);
    const first = await create(m.api, { amount: 900 }, { 'idempotency-key': 'old' });
    await t.db.run("UPDATE idempotency_keys SET created_at = ? WHERE key = 'old'", new Date(Date.now() - 25 * 3_600_000).toISOString());
    const again = await create(m.api, { amount: 901 }, { 'idempotency-key': 'old' });
    expect(again.status).toBe(201);
    expect(again.body.id).not.toBe(first.body.id);
  });

  it('a request that is still in flight blocks a concurrent duplicate', async () => {
    const m = await merchant();
    await t.db.run(
      "INSERT INTO idempotency_keys (account_id, key, request_hash, status_code, response_json, created_at) VALUES (?, 'busy', 'x', 0, '', ?)",
      m.accountId,
      new Date().toISOString(),
    );
    const r = await create(m.api, {}, { 'idempotency-key': 'busy' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('idempotency_conflict');
  });
});

describe('ownership (IDOR) and mode separation', () => {
  it("another account's sessions and refunds are 404, and its list stays empty", async () => {
    const a = await merchant(),
      b = await merchant();
    const s = (await create(a.api)).body;
    expect((await b.api.get(`/v1/payment-sessions/${s.id}`)).status).toBe(404);
    expect((await b.api.post(`/v1/payment-sessions/${s.id}/refunds`, {})).status).toBe(404);
    expect((await b.api.get('/v1/payment-sessions')).body.data).toEqual([]);
    expect((await a.api.get(`/v1/payment-sessions/${s.id}`)).status).toBe(200);
    for (const id of ['pay_x', "pay_' OR 1=1--", '..%2f..', 'a'.repeat(90)])
      expect((await a.api.get(`/v1/payment-sessions/${encodeURIComponent(id)}`)).status, id).toBe(404);
  });

  it('a test key never sees live data and a live key never sees test data', async () => {
    const m = await merchant();
    const testSession = (await create(m.api)).body;
    const liveApi = new ApiClient(t.app, await createApiKey(m.c, 'live'));
    // live session row (the live gateway is not configured here, so it is inserted directly)
    await t.db.run(
      "INSERT INTO checkout_sessions (id, account_id, mode, amount, currency, provider, provider_ref, status, expires_at, created_at) VALUES ('pay_liveliveliveliveliveli', ?, 'live', 5000, 'USD', 'stripe', 'pi_live_1', 'open', ?, ?)",
      m.accountId,
      new Date(Date.now() + 3_600_000).toISOString(),
      new Date().toISOString(),
    );
    expect((await m.api.get('/v1/payment-sessions/pay_liveliveliveliveliveli')).status).toBe(404);
    expect((await m.api.post('/v1/payment-sessions/pay_liveliveliveliveliveli/refunds', {})).status).toBe(404);
    expect((await liveApi.get(`/v1/payment-sessions/${testSession.id}`)).status).toBe(404);
    expect((await m.api.get('/v1/payment-sessions')).body.data.map((s: { id: string }) => s.id)).toEqual([testSession.id]);
    expect((await liveApi.get('/v1/payment-sessions')).body.data.map((s: { id: string }) => s.id)).toEqual(['pay_liveliveliveliveliveli']);
    expect((await liveApi.get('/v1/balance')).body.mode).toBe('live');
  });

  it('legacy simulated payments are not payment sessions', async () => {
    const m = await merchant();
    const p = (await m.c.post('/api/payments/test', { amount: 1_000, currency: 'USD', outcome: 'succeeded' })).body;
    expect((await m.api.get(`/v1/payment-sessions/${p.id}`)).status).toBe(404);
    expect((await m.api.get('/v1/payment-sessions')).body.data).toEqual([]);
  });

  it('live sessions without live Stripe keys answer 503 payments_unavailable and never use the sandbox', async () => {
    const m = await merchant('live');
    const r = await create(m.api);
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('payments_unavailable');
    expect(await t.db.all('SELECT 1 FROM checkout_sessions WHERE account_id = ?', m.accountId)).toHaveLength(0);
  });
});

describe('listing and balance', () => {
  it('paginates with a cursor, filters by status and currency, and never lists secrets', async () => {
    const m = await merchant();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await create(m.api, { amount: 1_000 + i, currency: i % 2 ? 'eur' : 'usd' })).body.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const r = await m.api.get(`/v1/payment-sessions?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(r.status).toBe(200);
      for (const s of r.body.data) {
        PaymentSessionSchema.parse(s);
        expect(s).not.toHaveProperty('clientSecret');
        expect(s).not.toHaveProperty('publishableKey');
      }
      seen.push(...r.body.data.map((s: { id: string }) => s.id));
      cursor = r.body.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect([...seen].sort()).toEqual([...ids].sort());
    expect((await m.api.get('/v1/payment-sessions?currency=eur')).body.data).toHaveLength(2);
    expect((await m.api.get('/v1/payment-sessions?currency=EUR')).body.data).toHaveLength(2);
    expect((await m.api.get('/v1/payment-sessions?status=succeeded')).body.data).toHaveLength(0);
    expect((await m.api.get('/v1/payment-sessions?status=open')).body.data).toHaveLength(5);
    expect((await m.api.get('/v1/payment-sessions?status=pending')).status).toBe(400); // "pending" is not a status of anything we return
    for (const bad of ['limit=0', 'limit=101', 'status=bogus', 'currency=gbp', 'cursor=garbage'])
      expect((await m.api.get(`/v1/payment-sessions?${bad}`)).status, bad).toBe(400);
  });

  it('GET /v1/balance: per currency, only the key’s mode, derived from the ledger', async () => {
    const m = await merchant();
    const r = await m.api.get('/v1/balance');
    expect(r.body).toEqual({
      mode: 'test',
      balances: [
        { currency: 'USD', available: 0, pending: 0 },
        { currency: 'EUR', available: 0, pending: 0 },
        { currency: 'BRL', available: 0, pending: 0 },
      ],
      settlementDays: 2,
    });
    const s = (await create(m.api, { amount: 10_000 })).body;
    await new ApiClient(t.app, null).post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN });
    expect((await m.api.get('/v1/balance')).body.balances[0]).toEqual({ currency: 'USD', available: 0, pending: 9_680 });
    const liveApi = new ApiClient(t.app, await createApiKey(m.c, 'live'));
    expect((await liveApi.get('/v1/balance')).body.balances[0]).toEqual({ currency: 'USD', available: 0, pending: 0 }); // test money is not live money
  });
});

describe('hosted checkout (public)', () => {
  const pub = () => new ApiClient(t.app, null);
  const confirm = (id: string, scenario: string, h: Record<string, string> = { origin: ORIGIN }) =>
    pub().post(`/api/checkout/${id}/sandbox-confirm`, { scenario }, h);

  it('serves what the customer needs and nothing else: no email, no account, no key info', async () => {
    const m = await merchant();
    const s = (
      await create(m.api, {
        amount: 5_000,
        currency: 'eur',
        customerEmail: 'secret.customer@example.com',
        description: 'Shoes',
        returnUrl: 'https://shop.example/ok',
        metadata: { internal: 'x' },
      })
    ).body;
    const r = await pub().get(`/api/checkout/${s.id}`);
    expect(r.status).toBe(200);
    const c = CheckoutPublicSchema.parse(r.body);
    expect(c).toMatchObject({
      id: s.id,
      mode: 'test',
      gateway: 'sandbox',
      merchantName: 'Ada Lovelace',
      amount: 5_000,
      currency: 'EUR',
      description: 'Shoes',
      status: 'open',
      failureCode: null,
      returnUrl: 'https://shop.example/ok',
    });
    expect(c.clientSecret).toBeTruthy();
    expect(c.publishableKey).toBeTruthy();
    expect(c.testCards).toEqual(TEST_CARDS);
    const text = r.raw;
    for (const leak of [
      'secret.customer',
      m.accountId,
      m.session.user.id,
      m.secret.slice(0, 15),
      'customerEmail',
      'metadata',
      'accountId',
      'sk_test_',
    ])
      expect(text).not.toContain(leak);
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('uses the KYC company name when there is one and falls back to the owner when it cannot be read', async () => {
    const m = await merchant();
    const s = (await create(m.api)).body;
    const enc = encryptField(t.env.encryptionKey, JSON.stringify({ legalName: 'Acme GmbH' }), `account:${m.accountId}:kyc`);
    await t.db.run('UPDATE accounts SET kyc_details_enc = ? WHERE id = ?', enc, m.accountId);
    expect((await pub().get(`/api/checkout/${s.id}`)).body.merchantName).toBe('Acme GmbH');
    await t.db.run("UPDATE accounts SET kyc_details_enc = 'v1.garbage.garbage.garbage' WHERE id = ?", m.accountId);
    expect((await pub().get(`/api/checkout/${s.id}`)).body.merchantName).toBe('Ada Lovelace');
    await t.db.run(
      'UPDATE accounts SET kyc_details_enc = ? WHERE id = ?',
      encryptField(t.env.encryptionKey, JSON.stringify({ legalName: 'Wrong AAD' }), 'account:other:kyc'),
      m.accountId,
    );
    expect((await pub().get(`/api/checkout/${s.id}`)).body.merchantName).toBe('Ada Lovelace');
  });

  it('validates the id before touching the database; unknown ids are 404', async () => {
    for (const id of [
      'x',
      'pay_short',
      `pay_${'A'.repeat(23)}`,
      `pay_${'A'.repeat(21)}!`,
      "pay_' OR '1'='1",
      `pay_${'A'.repeat(22)}`,
      '%00',
    ]) {
      for (const suffix of ['', '/status'])
        expect((await pub().get(`/api/checkout/${encodeURIComponent(id)}${suffix}`)).status, id).toBe(404);
      expect((await confirm(encodeURIComponent(id), 'success')).status, id).toBe(404);
    }
  });

  it('a successful sandbox payment: succeeded, fee/net, two ledger entries, no more secrets, brand recorded', async () => {
    const m = await merchant();
    const s = (await create(m.api, { amount: 10_000 })).body;
    const r = await confirm(s.id, 'success');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'succeeded', failureCode: null, returnUrl: null });
    expect((await t.db.one<{ status: string }>('SELECT status FROM checkout_sessions WHERE id = ?', s.id))!.status).toBe('completed');
    expect(await t.db.one('SELECT * FROM payments WHERE id = ?', s.id)).toMatchObject({
      id: s.id, // the payment reuses the session's id
      status: 'succeeded',
      fee: 320,
      net: 9_680,
      card_brand: 'visa',
    });
    expect(
      (await t.db.all<{ type: string; amount: number }>('SELECT type, amount FROM ledger_entries WHERE ref_id = ? ORDER BY id', s.id)).map(
        (x) => [x.type, Number(x.amount)],
      ),
    ).toEqual([
      ['payment', 10_000],
      ['fee', -320],
    ]);
    const after = (await pub().get(`/api/checkout/${s.id}`)).body;
    expect(after).toMatchObject({ status: 'succeeded', clientSecret: null, publishableKey: null }); // hosted checkout payload: nothing left to pay
    expect((await pub().get(`/api/checkout/${s.id}/status`)).body).toEqual({
      status: 'succeeded',
      failureCode: null,
      returnUrl: null,
      mbway: null,
      pix: null,
    });
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body).toMatchObject({ status: 'succeeded' });
    expect((await confirm(s.id, 'success')).status).toBe(409); // cannot be paid twice
    expect(await t.db.all('SELECT 1 FROM ledger_entries WHERE ref_id = ?', s.id)).toHaveLength(2);
    expect(
      await t.db.all("SELECT 1 FROM audit_log WHERE type IN ('payment_session.created','payment.succeeded') AND meta LIKE ?", `%${s.id}%`),
    ).toHaveLength(2);
  });

  it('scenarios: 3-D Secure counts as paid, declines fail with the matching code', async () => {
    const m = await merchant();
    const run = async (scenario: string) => {
      const s = (await create(m.api)).body;
      return (await confirm(s.id, scenario)).body;
    };
    expect(await run('requires_authentication')).toMatchObject({ status: 'succeeded' });
    expect(await run('declined_funds')).toMatchObject({ status: 'failed', failureCode: 'insufficient_funds' });
    expect(await run('declined')).toMatchObject({ status: 'failed', failureCode: 'card_declined' });
    const failed = (await create(m.api)).body;
    await confirm(failed.id, 'declined');
    expect(await t.db.all('SELECT 1 FROM ledger_entries WHERE ref_id = ?', failed.id)).toHaveLength(0);
    expect((await confirm(failed.id, 'success')).status).toBe(409);
  });

  it('a payment only exists once the card has an outcome; a decline creates a failed payment with the session id', async () => {
    const m = await merchant();
    const s = (await create(m.api)).body;
    expect(await t.db.all('SELECT 1 FROM payments WHERE id = ?', s.id)).toHaveLength(0);
    await confirm(s.id, 'declined_funds');
    expect(await t.db.one('SELECT * FROM payments WHERE id = ?', s.id)).toMatchObject({
      status: 'failed',
      failure_code: 'insufficient_funds',
      fee: 0,
      net: 0,
      method: 'card',
      amount: 10_000,
    });
    const dash = (await m.c.get('/api/payments?status=failed')).body.data;
    expect(dash.map((p: { id: string }) => p.id)).toContain(s.id);
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.status).toBe('failed');
  });

  it('validates the confirm body, needs an allowed Origin, and never works on live or stripe sessions', async () => {
    const m = await merchant();
    const s = (await create(m.api)).body;
    expect((await confirm(s.id, 'bogus')).status).toBe(400);
    expect((await pub().post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'success', amount: 1 }, { origin: ORIGIN })).status).toBe(
      400,
    );
    const noOrigin = await pub().post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'success' });
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body.error.code).toBe('origin_invalid');
    expect((await confirm(s.id, 'success', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await t.db.one<{ status: string }>('SELECT status FROM checkout_sessions WHERE id = ?', s.id))!.status).toBe('open');
    expect(await t.db.all('SELECT 1 FROM payments WHERE id = ?', s.id)).toHaveLength(0);
    await t.db.run("UPDATE checkout_sessions SET provider = 'stripe' WHERE id = ?", s.id);
    expect((await confirm(s.id, 'success')).status).toBe(404);
    await t.db.run("UPDATE checkout_sessions SET provider = 'sandbox', mode = 'live' WHERE id = ?", s.id);
    expect((await confirm(s.id, 'success')).status).toBe(404);
  });

  it('concurrent confirmations charge once: one payment, two ledger entries, the rest answer 409', async () => {
    const m = await merchant();
    const s = (await create(m.api, { amount: 10_000 })).body;
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => confirm(s.id, 'success')));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(4);
    expect(await t.db.all('SELECT 1 FROM payments WHERE id = ?', s.id)).toHaveLength(1);
    expect(await t.db.all('SELECT 1 FROM ledger_entries WHERE ref_id = ?', s.id)).toHaveLength(2);
  });

  it('the amount and currency are fixed at creation: nothing the client sends later changes them', async () => {
    const m = await merchant();
    const s = (await create(m.api, { amount: 4_321, currency: 'eur' })).body;
    expect(
      (await pub().post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'success', amount: 1, currency: 'USD' }, { origin: ORIGIN }))
        .status,
    ).toBe(400);
    expect(await t.db.all('SELECT 1 FROM payments WHERE id = ?', s.id)).toHaveLength(0);
    await confirm(s.id, 'success');
    expect(await t.db.one('SELECT amount, currency FROM payments WHERE id = ?', s.id)).toMatchObject({ amount: 4_321, currency: 'EUR' });
  });

  it("another account cannot see a session or its payment through the dashboard, and the public page shows only that one link's data", async () => {
    const a = await merchant(),
      b = await merchant();
    const s = (await create(a.api, { amount: 2_000, customerEmail: 'private@example.com' })).body;
    await confirm(s.id, 'success');
    expect((await b.c.get(`/api/payments/${s.id}`)).status).toBe(404);
    expect((await b.c.get('/api/payments')).body.data).toEqual([]);
    expect((await a.c.get(`/api/payments/${s.id}`)).body).toMatchObject({ id: s.id, status: 'succeeded' });
    // the capability URL is only usable with the exact id: no listing, no enumeration
    expect((await pub().get('/api/checkout')).status).toBe(404);
    expect((await pub().get(`/api/checkout/pay_${'A'.repeat(22)}`)).status).toBe(404);
  });

  it('works for a signed-in merchant too (no CSRF token on this public endpoint)', async () => {
    const m = await merchant();
    const s = (await create(m.api)).body;
    const r = await m.c.post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'success' }, { 'x-csrf-token': '' });
    expect(r.status).toBe(200);
  });
});

describe('expiry', () => {
  it('an open session past expires_at becomes expired on access, creates NO payment, and cannot be paid', async () => {
    const m = await merchant();
    const s = (await create(m.api)).body;
    await t.db.run('UPDATE checkout_sessions SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), s.id);
    const pubRes = await new ApiClient(t.app, null).get(`/api/checkout/${s.id}`);
    expect(pubRes.body).toMatchObject({ status: 'expired', clientSecret: null, publishableKey: null });
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body).toMatchObject({ status: 'expired' });
    expect(
      (await new ApiClient(t.app, null).post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN })).status,
    ).toBe(409);
    expect(await t.db.all('SELECT 1 FROM payments WHERE id = ?', s.id)).toHaveLength(0); // never charged: never a payment
    expect((await m.c.get('/api/payments')).body.data.map((p: { id: string }) => p.id)).not.toContain(s.id);
    expect(await t.db.all("SELECT 1 FROM audit_log WHERE type = 'payment_session.expired' AND meta LIKE ?", `%${s.id}%`)).toHaveLength(1);
  });

  it('expired-but-unswept sessions are not payable even before anything touches them', async () => {
    const m = await merchant();
    const s = (await create(m.api)).body;
    await t.db.run('UPDATE checkout_sessions SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), s.id);
    const r = await new ApiClient(t.app, null).post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN });
    expect(r.status).toBe(409);
    expect(await t.db.all('SELECT 1 FROM ledger_entries WHERE ref_id = ?', s.id)).toHaveLength(0);
    expect(await t.db.all('SELECT 1 FROM payments WHERE id = ?', s.id)).toHaveLength(0);
  });

  it('a session that already has a failed payment stays failed when it passes its expiry', async () => {
    const m = await merchant();
    const s = (await create(m.api)).body;
    await new ApiClient(t.app, null).post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'declined' }, { origin: ORIGIN });
    await t.db.run('UPDATE checkout_sessions SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), s.id);
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.status).toBe('failed');
    expect((await t.db.one<{ status: string }>('SELECT status FROM payments WHERE id = ?', s.id))!.status).toBe('failed');
  });

  it('lists and filters by the session vocabulary (open | succeeded | failed | refunded | expired)', async () => {
    const m = await merchant();
    const open = (await create(m.api)).body.id as string;
    const expired = (await create(m.api)).body.id as string;
    const ok = (await create(m.api)).body.id as string;
    const declined = (await create(m.api)).body.id as string;
    await t.db.run('UPDATE checkout_sessions SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), expired);
    const pub = new ApiClient(t.app, null);
    await pub.post(`/api/checkout/${ok}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN });
    await pub.post(`/api/checkout/${declined}/sandbox-confirm`, { scenario: 'declined' }, { origin: ORIGIN });
    const ids = async (status: string) =>
      (await m.api.get(`/v1/payment-sessions?status=${status}`)).body.data.map((s: { id: string }) => s.id);
    expect(await ids('open')).toEqual([open]);
    expect(await ids('expired')).toEqual([expired]);
    expect(await ids('succeeded')).toEqual([ok]);
    expect(await ids('failed')).toEqual([declined]);
    expect(await ids('refunded')).toEqual([]);
    // the dashboard payment list only has the two real payments
    expect((await m.c.get('/api/payments')).body.data.map((p: { id: string }) => p.id).sort()).toEqual([ok, declined].sort());
  });
});

describe('refunds through the API (sandbox gateway)', async () => {
  async function paid(m: Awaited<ReturnType<typeof merchant>>, amount = 10_000) {
    const s = (await create(m.api, { amount })).body;
    await new ApiClient(t.app, null).post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN });
    return s.id as string;
  }
  const refunded = async (id: string) =>
    Number(
      (await t.db.one<{ n: number }>("SELECT COALESCE(-SUM(amount),0) AS n FROM ledger_entries WHERE type = 'refund' AND ref_id = ?", id))!
        .n,
    );

  it('full refund: payment becomes refunded, the ledger gets −amount, the fee is kept', async () => {
    const m = await merchant();
    const id = await paid(m);
    const r = await m.api.post(`/v1/payment-sessions/${id}/refunds`, {});
    expect(r.status).toBe(201);
    const refund = RefundSchema.parse(r.body);
    expect(refund).toMatchObject({ paymentId: id, amount: 10_000, currency: 'USD', status: 'succeeded' });
    expect((await m.api.get(`/v1/payment-sessions/${id}`)).body.status).toBe('refunded');
    expect(await refunded(id)).toBe(10_000);
    expect((await m.api.get('/v1/balance')).body.balances[0].pending + (await m.api.get('/v1/balance')).body.balances[0].available).toBe(
      -320,
    );
    expect((await m.api.post(`/v1/payment-sessions/${id}/refunds`, {})).status).toBe(409);
  });

  it('partial refunds add up, cannot exceed what is left, and the last one completes the refund', async () => {
    const m = await merchant();
    const id = await paid(m);
    expect((await m.api.post(`/v1/payment-sessions/${id}/refunds`, { amount: 3_000 })).body.amount).toBe(3_000);
    expect(await t.db.one<{ status: string; net: number }>('SELECT status, net FROM payments WHERE id = ?', id)).toMatchObject({
      status: 'succeeded',
      net: 6_680,
    });
    const over = await m.api.post(`/v1/payment-sessions/${id}/refunds`, { amount: 7_001 });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('payment_not_refundable');
    expect(await refunded(id)).toBe(3_000);
    expect((await m.api.post(`/v1/payment-sessions/${id}/refunds`, { amount: 2_000 })).status).toBe(201);
    expect((await m.api.post(`/v1/payment-sessions/${id}/refunds`, {})).body.amount).toBe(5_000); // "everything that is left"
    expect(await t.db.one<{ status: string; net: number }>('SELECT status, net FROM payments WHERE id = ?', id)).toMatchObject({
      status: 'refunded',
      net: 0,
    });
    expect(await refunded(id)).toBe(10_000);
    expect((await m.api.post(`/v1/payment-sessions/${id}/refunds`, { amount: 1 })).body.error.code).toBe('payment_not_refundable');
  });

  it('only succeeded payments are refundable; the body is validated', async () => {
    const m = await merchant();
    const unpaid = (await create(m.api)).body.id as string;
    const r = await m.api.post(`/v1/payment-sessions/${unpaid}/refunds`, {});
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('payment_not_refundable');
    const id = await paid(m);
    for (const body of [
      { amount: 0 },
      { amount: -5 },
      { amount: 1.5 },
      { amount: '100' },
      { amount: 10, reason: 'x' },
      { status: 'refunded' },
    ])
      expect((await m.api.post(`/v1/payment-sessions/${id}/refunds`, body)).status, JSON.stringify(body)).toBe(400);
    expect(await refunded(id)).toBe(0);
  });

  it('the dashboard refund route refunds provider payments too, in full or partially', async () => {
    const m = await merchant();
    const id = await paid(m);
    const part = await m.c.post(`/api/payments/${id}/refund`, { amount: 4_000 });
    expect(part.status).toBe(200);
    expect(part.body).toMatchObject({ id, status: 'succeeded', net: 5_680 });
    const rest = await m.c.post(`/api/payments/${id}/refund`);
    expect(rest.status).toBe(200);
    expect(rest.body).toMatchObject({ status: 'refunded', net: 0 });
    expect(await refunded(id)).toBe(10_000);
    expect((await m.c.post(`/api/payments/${id}/refund`)).status).toBe(409);
    const other = await signedUp(t);
    expect((await other.c.post(`/api/payments/${id}/refund`)).status).toBe(404);
  });
});

describe('dashboard: create payment link', () => {
  it('creates a test session with the cookie session + CSRF, and it is a session, not a payment', async () => {
    const u = await approvedUser(t);
    const r = await u.c.post('/api/payment-sessions', { mode: 'test', amount: 7_000, currency: 'eur', description: 'Link' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(PaymentSessionSchema.parse(r.body)).toMatchObject({ mode: 'test', currency: 'EUR', status: 'open' });
    expect((await u.c.get(`/api/payments/${r.body.id}`)).status).toBe(404); // unpaid link: no payment yet
    expect((await u.c.get('/api/payments')).body.data).toEqual([]);
    expect(
      (await t.db.all("SELECT meta FROM audit_log WHERE type = 'payment_session.created'")).some((a) =>
        (a.meta as string).includes('"via":"dashboard"'),
      ),
    ).toBe(true);
  });

  it('is authenticated, CSRF-protected, strict and gated for live mode', async () => {
    const body = { mode: 'test', amount: 1_000, currency: 'usd' };
    expect((await new ApiClient(t.app, null).post('/api/payment-sessions', body, { origin: ORIGIN })).status).toBe(401);
    const u = await approvedUser(t);
    expect((await u.c.post('/api/payment-sessions', body, { 'x-csrf-token': 'wrong' })).status).toBe(403);
    expect((await u.c.post('/api/payment-sessions', { ...body, status: 'succeeded' })).status).toBe(400);
    expect((await u.c.post('/api/payment-sessions', { amount: 1_000, currency: 'usd' })).status).toBe(400); // mode is required
    expect((await u.c.post('/api/payment-sessions', { ...body, currency: 'gbp' })).status).toBe(400);
    // live: KYC → verified email → configured gateway
    const fresh = await signedUp(t);
    const noKyc = await fresh.c.post('/api/payment-sessions', { ...body, mode: 'live' });
    expect(noKyc.status).toBe(403);
    expect(noKyc.body.error.code).toBe('live_mode_unavailable');
    await approveKyc(t, fresh.session.account.id);
    await t.db.run('UPDATE users SET email_verified_at = NULL WHERE account_id = ?', fresh.session.account.id); // sign-up verifies the e-mail; force the unverified state
    const unverified = await fresh.c.post('/api/payment-sessions', { ...body, mode: 'live' });
    expect(unverified.body.error.code).toBe('email_not_verified');
    const live = await u.c.post('/api/payment-sessions', { ...body, mode: 'live' });
    expect(live.status).toBe(503);
    expect(live.body.error.code).toBe('payments_unavailable');
  });
});
