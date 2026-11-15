import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { AcquirerStore } from '../src/modules/acquirer/store.js';
import { GatewayRegistry } from '../src/modules/gateway/registry.js';
import { buildLoggerOptions } from '../src/lib/logger.js';
import { ApiClient, Client, STRIPE_ENV, approvedUser, createApiKey, makeApp, type TestCtx } from './helpers.js';
import { paymentIntent, signPayload, stripeEvent } from './fake-stripe.js';
import { acquirerApp, fakeStripes, keysFor, removeKeys, resetAcquirer, saveKeys } from './acquirer-helpers.js';

let ctx: Awaited<ReturnType<typeof acquirerApp>>;
const t = () => ctx.t;
beforeAll(async () => {
  ctx = await acquirerApp();
});
afterAll(async () => {
  await ctx.t.app.close();
});
beforeEach(async () => {
  await resetAcquirer(ctx.t, ctx, ctx.staff.id);
});

const gw = (app: FastifyInstance = t().app) => app.ctx.gateways;
async function merchant(app: TestCtx = t(), mode: 'test' | 'live' = 'test') {
  const u = await approvedUser(app);
  return { ...u, api: new ApiClient(app.app, await createApiKey(u.c, mode)), accountId: u.session.account.id as string };
}
async function newSession(m: { api: ApiClient }, over: Record<string, unknown> = {}) {
  const r = await m.api.post('/v1/payment-sessions', { amount: 10_000, currency: 'usd', ...over });
  return { status: r.status, body: r.body, id: r.body?.id as string };
}
const providerRef = async (id: string) =>
  (await t().db.one<{ provider_ref: string; provider: string }>('SELECT provider_ref, provider FROM checkout_sessions WHERE id = ?', id))!;

/** A signed Stripe webhook, exactly like Stripe sends it. */
async function deliver(app: FastifyInstance, mode: string, secret: string, event: object = stripeEvent('ping', {})) {
  const payload = JSON.stringify(event);
  const r = await app.inject({
    method: 'POST',
    url: `/webhooks/stripe/${mode}`,
    headers: { 'content-type': 'application/json', 'stripe-signature': signPayload(payload, secret) },
    payload,
  });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
}

describe('which keys the platform uses', () => {
  it('with nothing configured: test uses the sandbox, live refuses (503) and NEVER falls back to the sandbox', async () => {
    expect(gw().forMode('test').name).toBe('sandbox');
    expect(gw().sources()).toEqual({ test: 'none', live: 'none' });
    const m = await merchant(t(), 'live');
    const r = await newSession(m, {});
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('payments_unavailable');
    expect(() => gw().byName('sandbox', 'live')).toThrow();
  });

  it('keys saved in the console are used for NEW payments, immediately and only for their own mode', async () => {
    const m = await merchant();
    const before = await newSession(m);
    expect((await providerRef(before.id)).provider).toBe('sandbox');
    const k = keysFor('test');
    expect((await saveKeys(t(), ctx.c, ctx.staff, 'test', k)).status).toBe(200);
    expect(gw().sources()).toEqual({ test: 'admin', live: 'none' });
    const after = await newSession(m);
    expect(after.status, JSON.stringify(after.body)).toBe(201);
    expect((await providerRef(after.id)).provider).toBe('stripe');
    expect(ctx.byKey.get(k.secretKey)!.created).toHaveLength(1); // THIS key made the PaymentIntent
    // the hosted checkout hands the browser the saved PUBLISHABLE key
    const page = await new Client(t().app).get(`/api/checkout/${after.id}`);
    expect(page.body).toMatchObject({ gateway: 'stripe', publishableKey: k.publishableKey });
    // live is still unconfigured: a test credential is never used for live
    expect(() => gw().forMode('live')).toThrow();
    expect(() => gw().byName('stripe', 'live')).toThrow();
    // and the first session is still the sandbox's: it keeps working through the gateway it was created with
    expect((await providerRef(before.id)).provider).toBe('sandbox');
  });

  it('replacing the keys: new payments use the new key, a payment made with the old key can still be refunded (same account)', async () => {
    const a = keysFor('test');
    await saveKeys(t(), ctx.c, ctx.staff, 'test', a);
    const m = await merchant();
    const s = await newSession(m);
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const ref = (await providerRef(s.id)).provider_ref;
    const paid = stripeEvent(
      'payment_intent.succeeded',
      paymentIntent({ id: ref, amount: 10_000, currency: 'usd', paymentId: s.id, mode: 'test', brand: 'visa' }),
    );
    expect((await deliver(t().app, 'test', a.webhookSecret, paid)).status).toBe(200);
    const b = keysFor('test');
    const { webhookSecret: _w, ...partial } = b;
    void _w;
    expect((await saveKeys(t(), ctx.c, ctx.staff, 'test', partial)).status).toBe(200);
    const r = await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, { amount: 1_000 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(ctx.byKey.get(b.secretKey)!.refundsCreated).toHaveLength(1);
    expect(ctx.byKey.get(a.secretKey)!.refundsCreated).toHaveLength(0);
    const next = await newSession(m);
    expect(ctx.byKey.get(b.secretKey)!.created).toHaveLength(1);
    expect(next.status).toBe(201);
  });

  it('the webhook endpoint verifies with the saved signing secret, and a rotated secret takes over at once', async () => {
    const a = keysFor('test');
    await saveKeys(t(), ctx.c, ctx.staff, 'test', a);
    expect((await deliver(t().app, 'test', a.webhookSecret)).status).toBe(200);
    expect((await deliver(t().app, 'test', 'whsec_' + 'z'.repeat(8) + 'Q1w2E3r4T5y6')).status).toBe(400); // another secret: refused
    const rotated = keysFor('test');
    expect((await saveKeys(t(), ctx.c, ctx.staff, 'test', { ...a, webhookSecret: rotated.webhookSecret })).status).toBe(200);
    expect((await deliver(t().app, 'test', a.webhookSecret)).status).toBe(400); // the old secret no longer opens it
    expect((await deliver(t().app, 'test', rotated.webhookSecret)).status).toBe(200);
  });

  it('removing the keys: test goes back to the sandbox, live refuses payments, the webhook answers 503 (the provider retries)', async () => {
    const live = keysFor('live');
    await saveKeys(t(), ctx.c, ctx.staff, 'live', live);
    await saveKeys(t(), ctx.c, ctx.staff, 'test', keysFor('test'));
    expect(gw().forMode('live').name).toBe('stripe');
    expect((await removeKeys(t(), ctx.c, ctx.staff, 'live')).status).toBe(200);
    expect(() => gw().forMode('live')).toThrowError(/not enabled/);
    expect((await deliver(t().app, 'live', live.webhookSecret)).status).toBe(503);
    expect((await removeKeys(t(), ctx.c, ctx.staff, 'test')).status).toBe(200);
    expect(gw().forMode('test').name).toBe('sandbox');
    expect(gw().sources()).toEqual({ test: 'none', live: 'none' });
  });
});

describe('the legacy environment keys: a fallback, never the winner', () => {
  it('are used while nothing is saved in the console, lose to the console, and come back when the console keys are removed', async () => {
    const stripes = fakeStripes();
    const e = await makeApp({ ...STRIPE_ENV }, { stripeFactory: stripes.factory });
    try {
      const { c, staff } = await (await import('./admin-helpers.js')).staffClient(e);
      expect(gw(e.app).sources()).toEqual({ test: 'environment', live: 'environment' });
      const status = (await c.get('/api/admin/acquirer')).body.providers[0].modes;
      expect(status[0]).toMatchObject({ source: 'environment', configured: true, publishableKey: STRIPE_ENV.STRIPE_TEST_PUBLISHABLE_KEY });
      expect(status[0].secretKeyHint).toMatch(/^sk_test_…/);
      expect(JSON.stringify(status)).not.toContain(STRIPE_ENV.STRIPE_TEST_SECRET_KEY);
      const k = keysFor('test');
      expect((await saveKeys(e, c, staff, 'test', k)).status).toBe(200);
      expect(gw(e.app).sources().test).toBe('admin');
      expect(gw(e.app).forMode('test')).toMatchObject({ publishableKey: k.publishableKey });
      expect(gw(e.app).sources().live).toBe('environment'); // the other mode is untouched
      expect((await removeKeys(e, c, staff, 'test')).status).toBe(200);
      expect(gw(e.app).sources().test).toBe('environment');
      expect(gw(e.app).forMode('test')).toMatchObject({ publishableKey: STRIPE_ENV.STRIPE_TEST_PUBLISHABLE_KEY });
    } finally {
      await e.app.close();
    }
  });
});

describe('several server instances, boot and failures', () => {
  it('a server that boots after the keys were saved already has them (loaded before the first request)', async () => {
    const k = keysFor('test');
    await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    const second = await makeApp({}, { database: t().database, stripeFactory: ctx.factory });
    try {
      expect(gw(second.app).forMode('test')).toMatchObject({ name: 'stripe', publishableKey: k.publishableKey });
      expect(gw(second.app).sources().test).toBe('admin');
    } finally {
      await second.app.close();
    }
  });

  it('another instance follows a change through the poll: new keys, then removal', async () => {
    const second = await makeApp({}, { database: t().database, stripeFactory: ctx.factory });
    try {
      expect(gw(second.app).forMode('test').name).toBe('sandbox');
      const a = keysFor('test');
      await saveKeys(t(), ctx.c, ctx.staff, 'test', a);
      expect(gw(second.app).forMode('test').name).toBe('sandbox'); // not yet: it has not looked
      await gw(second.app).refresh();
      expect(gw(second.app).forMode('test')).toMatchObject({ name: 'stripe', publishableKey: a.publishableKey });
      const b = keysFor('test');
      await saveKeys(t(), ctx.c, ctx.staff, 'test', { ...b, webhookSecret: a.webhookSecret });
      await gw(second.app).refresh();
      expect(gw(second.app).forMode('test')).toMatchObject({ publishableKey: b.publishableKey });
      await removeKeys(t(), ctx.c, ctx.staff, 'test');
      await gw(second.app).refresh();
      expect(gw(second.app).forMode('test').name).toBe('sandbox');
    } finally {
      await second.app.close();
    }
  });

  it('the background timer does the same on its own', async () => {
    const polling = await makeApp({}, { database: t().database, stripeFactory: ctx.factory, acquirer: { intervalMs: 40 } });
    try {
      const a = keysFor('test');
      await saveKeys(t(), ctx.c, ctx.staff, 'test', a);
      const until = Date.now() + 5_000;
      while (gw(polling.app).sources().test !== 'admin' && Date.now() < until) await new Promise((r) => setTimeout(r, 30));
      expect(gw(polling.app).forMode('test')).toMatchObject({ name: 'stripe', publishableKey: a.publishableKey });
    } finally {
      await polling.app.close();
    }
  });

  it('a failed refresh or reload keeps the gateways that work, and logs without any key', async () => {
    const k = keysFor('test');
    await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    const reg = new GatewayRegistry({ test: null, live: null }, undefined, ctx.factory);
    const real = new AcquirerStore(t().db, t().env.encryptionKey);
    const logs: object[] = [];
    reg.attach(real, { warn: (o) => void logs.push(o) });
    await reg.reload();
    expect(reg.forMode('test')).toMatchObject({ name: 'stripe', publishableKey: k.publishableKey });
    const down = Object.assign(Object.create(real), {
      versions: async () => {
        throw new Error('connection to postgresql://cashew_app:hunter2@db failed');
      },
      all: async () => {
        throw new Error('db down');
      },
    }) as AcquirerStore;
    reg.attach(down, { warn: (o) => void logs.push(o) });
    await reg.refresh(); // never throws: it is a poll
    await expect(reg.reload()).rejects.toThrow();
    expect(reg.forMode('test')).toMatchObject({ name: 'stripe', publishableKey: k.publishableKey });
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toMatch(/sk_test_|whsec_|hunter2|postgresql/);
  });

  it('a row that cannot be decrypted on a later reload does not take down a gateway that was working', async () => {
    const k = keysFor('test');
    await saveKeys(t(), ctx.c, ctx.staff, 'test', k);
    const reg = new GatewayRegistry({ test: null, live: null }, undefined, ctx.factory);
    reg.attach(new AcquirerStore(t().db, t().env.encryptionKey), { warn: () => undefined });
    await reg.reload();
    await t().admin.run("UPDATE acquirer_credentials SET secrets_enc = 'v1.AAAA.AAAA.AAAA', version = version + 1 WHERE mode = 'test'");
    await reg.reload();
    expect(reg.isUnreadable('test')).toBe(false);
    expect(reg.forMode('test')).toMatchObject({ name: 'stripe', publishableKey: k.publishableKey });
  });

  it('many reloads at once all finish and agree', async () => {
    await saveKeys(t(), ctx.c, ctx.staff, 'test', keysFor('test'));
    await Promise.all(Array.from({ length: 12 }, () => gw().reload()));
    expect(gw().forMode('test').name).toBe('stripe');
  });

  it('describe() and sources() carry no key, only names', async () => {
    const k = keysFor('live');
    await saveKeys(t(), ctx.c, ctx.staff, 'live', k);
    const blob = JSON.stringify({ d: gw().describe(), s: gw().sources() });
    expect(blob).toBe(JSON.stringify({ d: { test: 'sandbox', live: 'stripe' }, s: { test: 'none', live: 'admin' } }));
  });
});

describe('the logger censors credential fields wherever they appear', () => {
  it('never writes a secret key, a publishable key or a webhook secret', async () => {
    // assembled at run time: a literal key-shaped string would (rightly) trip the repository's secret scanner
    const [SECRET, PUBLIC, HOOK] = [
      `sk_${'live'}_AAAA1111bbbb2222CCCC`,
      `pk_${'live'}_AAAA1111bbbb2222CCCC`,
      `whsec_${'AAAA1111bbbb2222CCCC'}`,
    ];
    const lines: string[] = [];
    const app = Fastify({ logger: buildLoggerOptions(t().env, { write: (c) => void lines.push(c) }) });
    app.post('/x', async (req) => {
      req.log.info(
        {
          secretKey: SECRET,
          body: { webhookSecret: HOOK, publishableKey: PUBLIC },
        },
        'saving',
      );
      return {};
    });
    await app.inject({ method: 'POST', url: '/x', payload: {} });
    await app.close();
    const out = lines.join('');
    expect(out).toContain('saving');
    for (const secret of [SECRET, PUBLIC, HOOK]) expect(out).not.toContain(secret.slice(-12));
  });
});
