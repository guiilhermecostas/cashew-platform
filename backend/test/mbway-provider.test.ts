import { createHmac, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AcquirerStore } from '../src/modules/acquirer/store.js';
import { EaglepayClient, EaglepayGateway, verifyEagleSignature } from '../src/modules/gateway/mbway/eaglepay.js';
import { GatewayError } from '../src/modules/gateway/types.js';
import { reconcileCharge, sweepMbway } from '../src/modules/checkout/mbway.js';
import { ApiClient, approvedUser, createApiKey, makeApp, type TestCtx } from './helpers.js';
import { startFakeEaglepay, type FakeEaglepay } from './fake-eaglepay.js';

const CREDS = { clientId: 'client-abc-123', publicKey: 'pub_key_value_0123456789', secretKey: 'secret_key_value_9876543210' };
const CHARGE = {
  sessionId: 'pay_AAAAAAAAAAAAAAAAAAAAAA',
  accountId: 'acct_x',
  mode: 'live' as const,
  amount: 10_000,
  description: 'Online course',
  customer: { name: 'Rita Almeida', email: 'rita@example.pt', phone: '+351912345678', taxId: '123456789' },
  postbackUrl: 'https://app.example/webhooks/eaglepay',
  now: new Date(),
};
const sign = (secret: string, ts: string | number, raw: string | Buffer) =>
  `sha256=${createHmac('sha256', secret).update(`${ts}.`).update(raw).digest('hex')}`;
const failure = async (p: Promise<unknown>): Promise<GatewayError> => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(GatewayError);
    return e as GatewayError;
  }
  throw new Error('expected a GatewayError');
};

let fake: FakeEaglepay;
beforeAll(async () => {
  fake = await startFakeEaglepay();
});
afterAll(async () => {
  await fake.close();
});

describe('the payment partner client', () => {
  const client = (over: { timeoutMs?: number } = {}) => new EaglepayClient(CREDS, { baseUrl: fake.url, ...over });

  it('sends exactly the documented request: the public key only on creation, the NIF and phone in the body, our session id as the reference', async () => {
    fake.calls.length = 0;
    const r = await client().createCharge(CHARGE);
    expect(r).toMatchObject({ vatRateBps: 2300, vatAmount: 2300, totalAmount: 12_300 });
    expect(Date.parse(r.expiresAt)).toBeGreaterThan(Date.now());
    const c = fake.calls[0]!;
    expect(c.method).toBe('POST');
    expect(c.path).toBe('/api/v1/public/payment/transaction');
    expect(c.headers['x-client-id']).toBe(CREDS.clientId);
    expect(c.headers['x-public-key']).toBe(CREDS.publicKey);
    expect(c.headers['x-secret-key']).toBeUndefined();
    expect(c.headers['content-type']).toBe('application/json');
    expect(c.body).toEqual({
      amount: 10_000,
      paymentMethod: 'mbway',
      currency: 'EUR',
      customer: {
        name: 'Rita Almeida',
        email: 'rita@example.pt',
        phone: '+351912345678',
        externalRef: CHARGE.sessionId,
        document: { number: '123456789' },
      },
      items: [{ title: 'Online course', unitPrice: 10_000, quantity: 1, tangible: false, externalRef: CHARGE.sessionId }],
      postbackUrl: CHARGE.postbackUrl,
    });
  });

  it('leaves the e-mail out when there is none, and a lookup uses the SECRET key only', async () => {
    fake.calls.length = 0;
    const r = await client().createCharge({ ...CHARGE, customer: { ...CHARGE.customer, email: null }, description: null });
    expect((fake.calls[0]!.body as { customer: Record<string, unknown> }).customer).not.toHaveProperty('email');
    await client().lookup(r.providerRef);
    const l = fake.calls[1]!;
    expect(l.method).toBe('GET');
    expect(l.headers['x-secret-key']).toBe(CREDS.secretKey);
    expect(l.headers['x-public-key']).toBeUndefined();
  });

  it.each([
    ['400', 'rejected'],
    ['401', 'rejected'],
    ['429', 'unavailable'],
    ['500', 'unavailable'],
    ['bad-json', 'unavailable'],
    ['bad-shape', 'unavailable'],
    ['huge', 'unavailable'],
    ['redirect', 'unavailable'],
    ['wrong-base', 'rejected'],
    ['wrong-total', 'rejected'],
  ] as const)('creation answer "%s" is classified %s, and nothing of the partner\'s text or our secrets leaks', async (mode, kind) => {
    fake.mode.create = mode;
    const e = await failure(client().createCharge(CHARGE));
    fake.mode.create = undefined;
    expect(e.kind).toBe(kind);
    const everything = JSON.stringify({ m: e.message, d: e.detail, s: String(e.stack?.split('\n')[0]) });
    for (const secret of ['LEAK', CREDS.secretKey, CREDS.publicKey, '123456789', '912345678', 'Rita', 'do not forward'])
      expect(everything, secret).not.toContain(secret);
  });

  it('a partner that never answers is "unavailable" after the timeout', async () => {
    fake.mode.create = 'timeout';
    const e = await failure(client({ timeoutMs: 250 }).createCharge(CHARGE));
    fake.mode.create = undefined;
    expect(e.kind).toBe('unavailable');
    expect(e.detail).toBe('eaglepay:timeout');
  });

  it('maps every status of a lookup, refuses an answer about another transaction, and never puts a doubtful id in the URL', async () => {
    const id = (await client().createCharge(CHARGE)).providerRef;
    const look = async (status: string) => {
      fake.txs.get(id)!.status = status;
      return client().lookup(id);
    };
    expect(await look('pending')).toEqual({ state: 'awaiting' });
    expect(await look('processing')).toEqual({ state: 'awaiting' });
    expect(await look('completed')).toMatchObject({ state: 'paid', grossAmount: 10_000 });
    expect(await look('rejected')).toEqual({ state: 'failed', failureCode: 'mbway_rejected' });
    expect(await look('refunded')).toEqual({ state: 'reversed', kind: 'refunded' });
    expect(await look('chargeback')).toEqual({ state: 'reversed', kind: 'chargeback' });
    expect(await look('something-new')).toEqual({ state: 'unknown' });
    fake.mode.lookup = 'wrong-id';
    expect((await failure(client().lookup(id))).kind).toBe('rejected');
    fake.mode.lookup = undefined;
    for (const bad of ['../balance', 'a/b', 'a b', '', 'x'.repeat(101), 'a?b=1'])
      expect((await failure(client().lookup(bad))).kind, bad).toBe('rejected');
    expect((await failure(client().lookup('no-such-transaction'))).kind).toBe('rejected'); // 404: never confirms anything
    fake.mode.lookup = '500';
    expect((await failure(client().lookup(id))).kind).toBe('unavailable');
    fake.mode.lookup = undefined;
  });

  it('verifies credentials with a cheap authenticated call and says no to wrong ones', async () => {
    await expect(client().verifyCredentials()).resolves.toBeUndefined();
    fake.mode.balance = '401';
    expect((await failure(client().verifyCredentials())).kind).toBe('rejected');
    fake.mode.balance = undefined;
  });
});

describe('the webhook signature (X-Eagle-Signature over "<timestamp>.<raw body>")', () => {
  const now = new Date('2026-11-14T12:00:00Z');
  const ts = String(Math.floor(now.getTime() / 1000));
  const raw = Buffer.from(JSON.stringify({ transactionId: 'tx-1', enStatusTransaction: 'paid', value: 100 }));
  const check = (h: { signature?: string; timestamp?: string }, body: Buffer = raw, secret = CREDS.secretKey, at = now) =>
    verifyEagleSignature(body, h, secret, at);

  it('accepts a correct signature, a few seconds old or ahead', () => {
    expect(() => check({ signature: sign(CREDS.secretKey, ts, raw), timestamp: ts })).not.toThrow();
    const early = String(Number(ts) - 299);
    expect(() => check({ signature: sign(CREDS.secretKey, early, raw), timestamp: early })).not.toThrow();
    const ahead = String(Number(ts) + 299);
    expect(() => check({ signature: sign(CREDS.secretKey, ahead, raw), timestamp: ahead })).not.toThrow();
  });

  it('refuses everything else with the same short error', () => {
    const good = sign(CREDS.secretKey, ts, raw);
    const stale = String(Number(ts) - 301);
    const future = String(Number(ts) + 301);
    const cases: Array<[string, () => void]> = [
      ['no headers', () => check({})],
      ['no signature', () => check({ timestamp: ts })],
      ['no timestamp', () => check({ signature: good })],
      ['tampered body', () => check({ signature: good, timestamp: ts }, Buffer.from(raw.toString().replace('100', '999')))],
      ['wrong secret', () => check({ signature: sign('another-secret', ts, raw), timestamp: ts })],
      ['stale timestamp', () => check({ signature: sign(CREDS.secretKey, stale, raw), timestamp: stale })],
      ['future timestamp', () => check({ signature: sign(CREDS.secretKey, future, raw), timestamp: future })],
      ['timestamp from another request', () => check({ signature: good, timestamp: String(Number(ts) + 1) })],
      ['not a number', () => check({ signature: good, timestamp: 'now' })],
      ['signature without the prefix', () => check({ signature: good.slice(7), timestamp: ts })],
      ['uppercase hex', () => check({ signature: good.toUpperCase(), timestamp: ts })],
      ['shorter signature', () => check({ signature: good.slice(0, -2), timestamp: ts })],
      ['longer signature', () => check({ signature: good + '00', timestamp: ts })],
      ['empty', () => check({ signature: '', timestamp: '' })],
    ];
    for (const [name, fn] of cases) {
      try {
        fn();
        throw new Error(`${name}: accepted`);
      } catch (e) {
        expect(e, name).toBeInstanceOf(GatewayError);
        expect((e as GatewayError).kind, name).toBe('rejected');
      }
    }
  });

  it('the gateway returns only WHAT to look up, and refuses a body without a transaction id', () => {
    const gw = new EaglepayGateway(CREDS, { baseUrl: fake.url });
    const body = Buffer.from(
      JSON.stringify({ transactionId: 'tx-9', enStatusTransaction: 'paid', externalId: 'pay_x', value: 12345, email: 'a@b.pt' }),
    );
    const sig = sign(CREDS.secretKey, ts, body);
    expect(gw.verifyWebhook(body, { signature: sig, timestamp: ts }, now)).toEqual({
      transactionId: 'tx-9',
      rawStatus: 'paid',
      externalId: 'pay_x',
    });
    const nothing = Buffer.from(JSON.stringify({ enStatusTransaction: 'paid' }));
    expect(() => gw.verifyWebhook(nothing, { signature: sign(CREDS.secretKey, ts, nothing), timestamp: ts }, now)).toThrow(GatewayError);
    const junk = Buffer.from('not json');
    expect(() => gw.verifyWebhook(junk, { signature: sign(CREDS.secretKey, ts, junk), timestamp: ts }, now)).toThrow(GatewayError);
  });
});

// ── live flows: the partner is the fake server, the credentials come from the console's store ────────────────────
describe('live MB WAY end to end', () => {
  let t: TestCtx;
  beforeAll(async () => {
    t = await makeApp();
    await install(CREDS);
  });
  afterAll(async () => {
    await t.app.close();
  });
  const ctx = () => t.app.ctx;
  async function install(c: typeof CREDS) {
    ctx().gateways.mbwayOptions = { baseUrl: fake.url };
    await new AcquirerStore(t.db, t.env.encryptionKey).put(
      'eaglepay',
      'live',
      { secrets: { secretKey: c.secretKey, publicKey: c.publicKey }, publicFields: { clientId: c.clientId }, hints: {} },
      { providerAccount: null, verifiedAt: new Date().toISOString(), staffId: 'stf_test', now: new Date().toISOString() },
    );
    await ctx().gateways.reload();
  }
  async function liveMerchant() {
    const u = await approvedUser(t);
    const secret = await createApiKey(u.c, 'live');
    const hook = await u.c.post('/api/developers/webhooks', {
      url: 'https://hooks.example.com/cashew',
      events: ['payment.succeeded', 'payment.failed'],
      mode: 'live',
    });
    expect(hook.status).toBe(201);
    return { ...u, api: new ApiClient(t.app, secret), accountId: u.session.account.id as string };
  }
  const start = async (m: Awaited<ReturnType<typeof liveMerchant>>, over: Record<string, unknown> = {}) => {
    const r = await m.api.post('/v1/payment-sessions', {
      amount: 10_000,
      currency: 'eur',
      paymentMethod: 'mbway',
      customer: { name: 'Rita Almeida', phone: `91${(randomBytes(3).readUIntBE(0, 3) % 9_000_000) + 1_000_000}`, taxId: '123456789' },
      ...over,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const charge = (await t.db.one<{ id: string; provider: string; provider_ref: string }>(
      'SELECT id, provider, provider_ref FROM mbway_charges WHERE session_id = ?',
      r.body.id,
    ))!;
    return { session: r.body, charge, tx: fake.txs.get(charge.provider_ref)! };
  };
  const hook = (body: unknown, over: { secret?: string; ts?: string | number; sig?: string; omit?: boolean } = {}) => {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    const ts = over.ts ?? Math.floor(Date.now() / 1000);
    return t.app.inject({
      method: 'POST',
      url: '/webhooks/eaglepay',
      headers: {
        'content-type': 'application/json',
        ...(over.omit
          ? {}
          : { 'x-eagle-signature': over.sig ?? sign(over.secret ?? CREDS.secretKey, ts, raw), 'x-eagle-timestamp': String(ts) }),
      },
      payload: raw,
    });
  };
  const lookups = () => fake.calls.filter((c) => c.method === 'GET' && c.path.startsWith('/api/v1/public/payment/transaction/')).length;
  const payment = (id: string) =>
    t.db.one<{ status: string; method: string; fee: number; net: number; failure_code: string | null }>(
      'SELECT status, method, fee, net, failure_code FROM payments WHERE id = ?',
      id,
    );
  const ledgerRows = async (id: string) =>
    Number((await t.db.one<{ n: string }>('SELECT COUNT(*) AS n FROM ledger_entries WHERE ref_id = ?', id))!.n);
  const events = async (accountId: string) =>
    (await t.db.all<{ type: string }>('SELECT type FROM webhook_events WHERE account_id = ? ORDER BY created_at, id', accountId)).map(
      (e) => e.type,
    );

  it('asks the partner with the right credentials and stores neither the NIF, the name nor the phone', async () => {
    const m = await liveMerchant();
    const { session, tx } = await start(m);
    expect(session).toMatchObject({
      status: 'open',
      mode: 'live',
      mbway: { status: 'awaiting_approval', totalAmount: 12_300, vat: { rate: 0.23, amount: 2300 } },
    });
    expect(tx.headers['x-client-id']).toBe(CREDS.clientId);
    expect(tx.headers['x-public-key']).toBe(CREDS.publicKey);
    expect((tx.body.customer as { document: { number: string } }).document.number).toBe('123456789');
    expect(tx.body.postbackUrl).toBe(`${t.env.origins[0]}/webhooks/eaglepay`);
    const dump = JSON.stringify([
      await t.db.all('SELECT * FROM mbway_charges WHERE session_id = ?', session.id),
      await t.db.all('SELECT * FROM checkout_sessions WHERE id = ?', session.id),
      await t.db.all('SELECT meta FROM audit_log WHERE account_id = ?', m.accountId),
    ]);
    for (const secret of ['Rita', 'Almeida', '123456789', '+3519']) expect(dump, secret).not.toContain(secret);
  });

  it('a signed webhook triggers a LOOKUP and the payment is booked from the lookup: base amount, fee on it, one announcement, even if the webhook arrives twice', async () => {
    const m = await liveMerchant();
    const { session, tx } = await start(m);
    tx.status = 'completed';
    const before = lookups();
    const body = { transactionId: tx.id, enStatusTransaction: 'paid', value: 100, fee: 1, netValue: 99 }; // REAIS in the webhook: never used
    const [a, b] = await Promise.all([hook(body), hook(body)]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(lookups() - before).toBeGreaterThanOrEqual(1);
    expect(await payment(session.id)).toMatchObject({ status: 'succeeded', method: 'mbway', fee: 175, net: 9_825 });
    expect(await ledgerRows(session.id)).toBe(2);
    expect(await events(m.accountId)).toEqual(['payment.succeeded']);
    expect((await hook(body)).statusCode).toBe(200); // a late duplicate is acknowledged and changes nothing
    expect(await ledgerRows(session.id)).toBe(2);
    expect((await m.api.get(`/v1/payment-sessions/${session.id}`)).body).toMatchObject({ status: 'succeeded', paymentMethod: 'mbway' });
  });

  it('a webhook that CLAIMS "paid" while the partner says pending books nothing (the body is never trusted)', async () => {
    const m = await liveMerchant();
    const { session, tx } = await start(m);
    const r = await hook({ transactionId: tx.id, enStatusTransaction: 'paid', value: 100 });
    expect(r.statusCode).toBe(200);
    expect(await payment(session.id)).toBeFalsy();
    expect((await m.api.get(`/v1/payment-sessions/${session.id}`)).body.mbway.status).toBe('awaiting_approval');
  });

  it('refuses forged, tampered, stale and unsigned webhooks with 400 and does not even look anything up', async () => {
    const m = await liveMerchant();
    const { session, tx } = await start(m);
    tx.status = 'completed';
    const before = lookups();
    const body = { transactionId: tx.id, enStatusTransaction: 'paid' };
    const raw = JSON.stringify(body);
    const ts = Math.floor(Date.now() / 1000);
    const bad = [
      await hook(body, { secret: 'not-our-secret' }),
      await hook(body, { omit: true }),
      await hook(body, { ts: ts - 400 }),
      await hook(body, { ts: ts + 400 }),
      await hook(raw.replace('paid', 'PAID'), { sig: sign(CREDS.secretKey, ts, raw), ts }),
      await hook('not json', { ts }),
    ];
    for (const r of bad) expect(r.statusCode).toBe(400);
    expect(lookups()).toBe(before);
    expect(await payment(session.id)).toBeFalsy();
  });

  it('answers 200 and ignores a transaction that is not ours', async () => {
    const before = await t.db.all('SELECT id FROM payments');
    const r = await hook({ transactionId: 'tx-not-ours', enStatusTransaction: 'paid', externalId: 'pay_AAAAAAAAAAAAAAAAAAAAAA' });
    expect(r.statusCode).toBe(200);
    expect(await t.db.all('SELECT id FROM payments')).toEqual(before);
  });

  it('a lost webhook never leaves money unbooked: the sweeper asks the partner (every 20 s at first), and a partner that cannot answer changes nothing', async () => {
    const m = await liveMerchant();
    const { session, tx } = await start(m);
    tx.status = 'completed';
    expect(await sweepMbway(ctx(), new Date(Date.now() + 5_000))).toBe(0); // not due yet
    fake.mode.lookup = '500';
    expect(await sweepMbway(ctx(), new Date(Date.now() + 30_000))).toBeGreaterThanOrEqual(1);
    expect(await payment(session.id)).toBeFalsy(); // the partner failed: no guess
    fake.mode.lookup = undefined;
    await sweepMbway(ctx(), new Date(Date.now() + 90_000));
    expect(await payment(session.id)).toMatchObject({ status: 'succeeded', method: 'mbway' });
  });

  it('checks every 20 s during the first 5 minutes, then every minute', async () => {
    const m = await liveMerchant();
    const { charge } = await start(m);
    const next = async () =>
      Date.parse(
        (await t.db.one<{ next_check_at: string }>('SELECT next_check_at FROM mbway_charges WHERE id = ?', charge.id))!.next_check_at,
      );
    const created = Date.parse(
      (await t.db.one<{ created_at: string }>('SELECT created_at FROM mbway_charges WHERE id = ?', charge.id))!.created_at,
    );
    expect(await next()).toBe(created + 20_000);
    await reconcileCharge(ctx(), charge.id, new Date(created + 60_000));
    expect(await next()).toBe(created + 80_000);
    await reconcileCharge(ctx(), charge.id, new Date(created + 6 * 60_000));
    expect(await next()).toBe(created + 7 * 60_000);
  });

  it('closes a charge that is still unpaid well after its expiry as mbway_expired (a failed payment, no money)', async () => {
    const m = await liveMerchant();
    const { session, charge } = await start(m);
    const expires = Date.parse(
      (await t.db.one<{ expires_at: string }>('SELECT expires_at FROM mbway_charges WHERE id = ?', charge.id))!.expires_at,
    );
    expect(await reconcileCharge(ctx(), charge.id, new Date(expires + 60_000))).toBe('waiting'); // the partner may answer a little late
    expect(await reconcileCharge(ctx(), charge.id, new Date(expires + 11 * 60_000))).toBe('expired');
    expect(await payment(session.id)).toMatchObject({ status: 'failed', failure_code: 'mbway_expired' });
    expect(await ledgerRows(session.id)).toBe(0);
    expect(await events(m.accountId)).toEqual(['payment.failed']);
  });

  it('a rejection by the partner fails the payment with mbway_rejected', async () => {
    const m = await liveMerchant();
    const { session, tx, charge } = await start(m);
    tx.status = 'rejected';
    expect(await reconcileCharge(ctx(), charge.id)).toBe('failed');
    expect(await payment(session.id)).toMatchObject({ status: 'failed', failure_code: 'mbway_rejected' });
  });

  it('an amount that is neither our base amount nor our total is NOT booked as a success: failed + flagged for staff', async () => {
    const m = await liveMerchant();
    const { session, tx, charge } = await start(m);
    tx.status = 'completed';
    fake.grossOf = () => 9_999;
    expect(await reconcileCharge(ctx(), charge.id)).toBe('flagged');
    fake.grossOf = undefined;
    expect(await payment(session.id)).toMatchObject({ status: 'failed', failure_code: 'mbway_rejected' });
    expect(await ledgerRows(session.id)).toBe(0);
    expect(await t.db.one<{ flag: string }>('SELECT flag FROM mbway_charges WHERE id = ?', charge.id)).toMatchObject({
      flag: 'amount_mismatch',
    });
    expect(
      Number(
        (await t.db.one<{ n: string }>(
          "SELECT COUNT(*) AS n FROM audit_log WHERE type = 'payment.mismatch' AND account_id = ?",
          m.accountId,
        ))!.n,
      ),
    ).toBe(1);
  });

  it('accepts the gross amount as the base amount or as the total the customer paid', async () => {
    for (const gross of [10_000, 12_300]) {
      const m = await liveMerchant();
      const { session, tx, charge } = await start(m);
      tx.status = 'completed';
      fake.grossOf = () => gross;
      expect(await reconcileCharge(ctx(), charge.id)).toBe('succeeded');
      fake.grossOf = undefined;
      expect(await payment(session.id)).toMatchObject({ status: 'succeeded', fee: 175 });
    }
  });

  it('a refund or chargeback on the partner side is flagged for staff and changes no money by itself', async () => {
    const m = await liveMerchant();
    const { session, tx, charge } = await start(m);
    tx.status = 'chargeback';
    expect(await reconcileCharge(ctx(), charge.id)).toBe('reversed');
    expect(await payment(session.id)).toBeFalsy();
    expect(
      await t.db.one<{ flag: string; status: string }>('SELECT flag, status FROM mbway_charges WHERE id = ?', charge.id),
    ).toMatchObject({ flag: 'provider_reversal' });
  });

  it("when the partner cannot start the charge nothing is created: 503 for an outage, 400 for a refusal, and the partner's words never reach the caller", async () => {
    const m = await liveMerchant();
    const count = async () =>
      Number((await t.db.one<{ n: string }>('SELECT COUNT(*) AS n FROM checkout_sessions WHERE account_id = ?', m.accountId))!.n);
    const customer = { name: 'Rita Almeida', phone: '913333333', taxId: '123456789' };
    const body = { amount: 10_000, currency: 'eur', paymentMethod: 'mbway', customer };
    for (const [mode, status, code] of [
      ['500', 503, 'processor_unavailable'],
      ['429', 503, 'processor_unavailable'],
      ['bad-json', 503, 'processor_unavailable'],
      ['400', 400, 'validation_error'],
    ] as const) {
      fake.mode.create = mode;
      const r = await m.api.post('/v1/payment-sessions', {
        ...body,
        customer: { ...customer, phone: `913${(randomBytes(3).readUIntBE(0, 3) % 9_000_000) + 1_000_000}`.slice(0, 9) },
      });
      fake.mode.create = undefined;
      expect(r.status, mode).toBe(status);
      expect(r.body.error.code, mode).toBe(code);
      expect(r.raw, mode).not.toContain('LEAK');
    }
    expect(await count()).toBe(0);
  });

  it('refuses the webhook (503) when no credentials are saved, and a charge whose credentials were removed is simply checked again later', async () => {
    const m = await liveMerchant();
    const { charge } = await start(m);
    await new AcquirerStore(t.db, t.env.encryptionKey).remove('eaglepay', 'live');
    await ctx().gateways.reload();
    expect((await hook({ transactionId: 'x' })).statusCode).toBe(503);
    expect(await reconcileCharge(ctx(), charge.id)).toBe('retry'); // no crash, no guess
    const blocked = await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'eur', paymentMethods: ['mbway'] });
    expect(blocked.status).toBe(503);
    expect(blocked.body.error.code).toBe('payments_unavailable');
    await install(CREDS); // back for the rest
    expect(await reconcileCharge(ctx(), charge.id)).toBe('waiting');
  });

  it('credentials that cannot be read (another encryption key) make a server that starts with them refuse live MB WAY, and one that already works keeps working', async () => {
    const m = await liveMerchant();
    await t.admin.run(
      "UPDATE acquirer_credentials SET secrets_enc = 'v1.AAAA.AAAA.AAAA', version = version + 1 WHERE provider = 'eaglepay'",
    );
    await ctx().gateways.reload(); // the running server keeps the gateway that was working (like the card keys)
    expect(ctx().gateways.isMbwayUnreadable()).toBe(false);
    const fresh = await makeApp({}, { database: t.database }); // a server booting now cannot read them: it refuses instead of using anything else
    try {
      expect(fresh.app.ctx.gateways.isMbwayUnreadable()).toBe(true);
      const r = await new ApiClient(fresh.app, m.api.secret).post('/v1/payment-sessions', {
        amount: 5000,
        currency: 'eur',
        paymentMethods: ['mbway'],
      });
      expect(r.status).toBe(503);
      expect(r.body.error.code).toBe('payments_unavailable');
    } finally {
      await fresh.app.close();
    }
    await install(CREDS);
  });
});
