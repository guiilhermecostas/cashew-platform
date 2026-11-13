import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WEBHOOK_LIMITS } from '@cashew/shared';
import { recordPayment } from '../src/modules/payments/payments.js';
import { Client, approvedUser, makeApp, reauth, signedUp, type TestCtx } from './helpers.js';
import { FakeSender } from './fake-webhook-sender.js';

const sender = new FakeSender();
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp({}, { webhooks: { sender, dispatcher: { perEndpointConcurrency: 50 } } });
});
afterAll(async () => {
  await t.app.close();
});

const body = (over: Record<string, unknown> = {}) => ({
  url: 'https://hooks.example.com/cashew',
  events: ['payment.succeeded', 'payout.paid'],
  ...over,
});
const W = '/api/developers/webhooks';
const accountOf = (u: { session: { account: { id: string } } }) => u.session.account.id;

describe('endpoints per mode', () => {
  it('defaults to test, filters the list by mode and caps endpoints per mode', async () => {
    const u = await approvedUser(t);
    const test = await u.c.post(W, body());
    expect(test.status).toBe(201);
    expect(test.body.webhook).toMatchObject({
      mode: 'test',
      enabled: true,
      disabledReason: null,
      consecutiveFailures: 0,
      previousSecretExpiresAt: null,
      lastDelivery: null,
    });
    await reauth(u.c);
    const live = await u.c.post(W, body({ mode: 'live', url: 'https://live.example.com/h' }));
    expect(live.status).toBe(201);
    expect(live.body.webhook.mode).toBe('live');
    expect((await u.c.get(W)).body.data).toHaveLength(2);
    expect((await u.c.get(`${W}?mode=live`)).body.data.map((w: { id: string }) => w.id)).toEqual([live.body.webhook.id]);
    expect((await u.c.get(`${W}?mode=test`)).body.data.map((w: { id: string }) => w.id)).toEqual([test.body.webhook.id]);
    expect((await u.c.get(`${W}?mode=nope`)).status).toBe(400);
    expect((await u.c.get(`${W}?extra=1`)).status).toBe(400);

    for (let i = 1; i < WEBHOOK_LIMITS.maxEndpointsPerMode; i++)
      expect((await u.c.post(W, body({ url: `https://h${i}.example.com/x` }))).status).toBe(201);
    const over = await u.c.post(W, body({ url: 'https://over.example.com/x' }));
    expect(over.status).toBe(409);
    expect((await u.c.post(W, body({ mode: 'live', url: 'https://live2.example.com/x' }))).status).toBe(201); // live has its own allowance
  });

  it('live endpoints need approved KYC and a recent password confirmation', async () => {
    const pending = await signedUp(t);
    const blocked = await pending.c.post(W, body({ mode: 'live' }));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('kyc_required');
    const u = await approvedUser(t);
    await t.db.run('UPDATE sessions SET reauth_at = ?', new Date(Date.now() - 11 * 60_000).toISOString());
    expect((await u.c.post(W, body({ mode: 'live' }))).body.error.code).toBe('recent_auth_required');
    await reauth(u.c);
    expect((await u.c.post(W, body({ mode: 'live' }))).status).toBe(201);
  });

  it('http and localhost URLs are refused without the development flag (field error on url)', async () => {
    const { c } = await signedUp(t);
    for (const url of [
      'http://localhost:3000/hook',
      'http://127.0.0.1:3000/hook',
      'https://localhost/hook',
      'http://hooks.example.com/x',
    ]) {
      const r = await c.post(W, body({ url }));
      expect(r.status, url).toBe(400);
      expect(r.body.error.fields.url, url).toBeTruthy();
    }
  });

  it('with WEBHOOK_ALLOW_PRIVATE_TARGETS (development) localhost works, other private targets still do not', async () => {
    const dev = await makeApp({ WEBHOOK_ALLOW_PRIVATE_TARGETS: 'true' }, { webhooks: { sender: new FakeSender() } });
    try {
      const { c } = await signedUp(dev);
      expect((await c.post(W, body({ url: 'http://localhost:3000/hook' }))).status).toBe(201);
      expect((await c.post(W, body({ url: 'http://127.0.0.1:3001/hook' }))).status).toBe(201);
      for (const url of ['http://10.0.0.5:3000/hook', 'http://169.254.169.254/x', 'http://192.168.0.2/x'])
        expect((await c.post(W, body({ url }))).status, url).toBe(400);
    } finally {
      await dev.app.close();
    }
  });

  it('validates strictly: unknown keys, bad events, missing fields', async () => {
    const { c } = await signedUp(t);
    for (const bad of [
      { ...body(), enabled: false },
      { ...body(), accountId: 'x' },
      { ...body(), mode: 'prod' },
      { ...body(), events: [] },
      { ...body(), events: ['webhook.test'] }, // not subscribable: test events are sent on demand
      { ...body(), events: ['payment.pending'] },
      { events: ['payment.succeeded'] },
      { url: 'https://a.example.com' },
    ])
      expect((await c.post(W, bad)).status, JSON.stringify(bad)).toBe(400);
  });
});

describe('account scoping and validation of every route', () => {
  it('foreign (and malformed) ids are 404 on every route; own ids with a foreign child id too', async () => {
    const a = await signedUp(t);
    const b = await signedUp(t);
    const mine = (await a.c.post(W, body())).body.webhook.id as string;
    const theirs = (await b.c.post(W, body())).body.webhook.id as string;
    await recordPayment(t.app.ctx, { accountId: accountOf(b), mode: 'test', amount: 1_000, currency: 'USD', outcome: 'succeeded' });
    await t.app.webhooks.tick(new Date(Date.now() + 1_000));
    const theirDelivery = (await t.db.one<{ id: string; event_id: string }>(
      'SELECT id, event_id FROM webhook_deliveries WHERE webhook_id = ?',
      theirs,
    ))!;
    await reauth(a.c);

    const probes: [Parameters<Client['req']>[0], string, unknown?][] = [
      ['PATCH', `${W}/${theirs}`, { enabled: false }],
      ['DELETE', `${W}/${theirs}`],
      ['POST', `${W}/${theirs}/rotate-secret`, {}],
      ['GET', `${W}/${theirs}/deliveries`],
      ['GET', `${W}/${theirs}/events/${theirDelivery.event_id}`],
      ['POST', `${W}/${theirs}/test`, {}],
      ['POST', `${W}/${theirs}/deliveries/${theirDelivery.id}/resend`, {}],
      // my endpoint, but somebody else's delivery / event
      ['GET', `${W}/${mine}/events/${theirDelivery.event_id}`],
      ['POST', `${W}/${mine}/deliveries/${theirDelivery.id}/resend`, {}],
      // malformed / unknown
      ['PATCH', `${W}/..%2F..`, { enabled: true }],
      ['GET', `${W}/whk_unknown/deliveries`],
      ['POST', `${W}/${'x'.repeat(80)}/test`, {}],
    ];
    for (const [m, url, b_] of probes) {
      const r = await a.c.req(m, url, b_);
      expect(r.status, `${m} ${url}`).toBe(404);
    }
    // nothing of theirs was touched
    expect((await t.db.one<{ enabled: number }>('SELECT enabled FROM webhooks WHERE id = ?', theirs))!.enabled).toBe(1);
    expect(await t.db.all('SELECT 1 FROM webhook_deliveries WHERE webhook_id = ?', theirs)).toHaveLength(1);
    expect((await a.c.get(W)).body.data.map((w: { id: string }) => w.id)).toEqual([mine]);
  });

  it('every new route answers 401 without a session', async () => {
    const anon = new Client(t.app);
    for (const [m, url, b] of [
      ['GET', `${W}`],
      ['POST', `${W}/whk_x/rotate-secret`, {}],
      ['GET', `${W}/whk_x/deliveries`],
      ['GET', `${W}/whk_x/events/evt_x`],
      ['POST', `${W}/whk_x/test`, {}],
      ['POST', `${W}/whk_x/deliveries/dlv_x/resend`, {}],
    ] as const)
      expect((await anon.req(m, url, b)).status, `${m} ${url}`).toBe(401);
  });

  it('action routes accept only an empty body; list routes validate their query', async () => {
    const u = await signedUp(t);
    const id = (await u.c.post(W, body())).body.webhook.id as string;
    await reauth(u.c);
    for (const path of ['rotate-secret', 'test']) expect((await u.c.post(`${W}/${id}/${path}`, { enabled: true })).status, path).toBe(400);
    expect((await u.c.post(`${W}/${id}/deliveries/dlv_x/resend`, { x: 1 })).status).toBe(400);
    for (const q of ['limit=0', 'limit=101', 'limit=abc', 'cursor=%%%', 'foo=1', `cursor=${'a'.repeat(300)}`])
      expect((await u.c.get(`${W}/${id}/deliveries?${q}`)).status, q).toBe(400);
    expect((await u.c.patch(`${W}/${id}`, { enabled: true, url: 'https://evil.example.com' })).status).toBe(400);
  });

  it('CSRF and Origin rules apply like on the other developer routes', async () => {
    const u = await signedUp(t);
    const id = (await u.c.post(W, body())).body.webhook.id as string;
    const noToken = await u.c.req('POST', `${W}/${id}/test`, {}, { 'x-csrf-token': 'wrong' });
    expect(noToken.status).toBe(403);
    const evil = new Client(t.app, { origin: 'https://evil.example.com' });
    evil.cookie = u.c.cookie;
    evil.csrf = u.c.csrf;
    expect((await evil.post(`${W}/${id}/test`, {})).status).toBe(403);
    expect((await evil.post(W, body())).status).toBe(403);
  });
});

describe('delivery log and event viewer', () => {
  it('lists deliveries newest first with cursor pagination, and shows the exact payload of an event', async () => {
    const u = await signedUp(t);
    const id = (await u.c.post(W, body({ events: ['payment.succeeded', 'payment.failed'] }))).body.webhook.id as string;
    for (let i = 0; i < 5; i++)
      await recordPayment(t.app.ctx, {
        accountId: accountOf(u),
        mode: 'test',
        amount: 1_000 + i,
        currency: 'USD',
        outcome: i === 4 ? 'failed' : 'succeeded',
      });
    sender.reset();
    sender.handler = (_r, n) => ({ status: n === 1 ? 500 : 200 });
    await t.app.webhooks.tick(new Date(Date.now() + 1_000));

    const p1 = await u.c.get(`${W}/${id}/deliveries?limit=2`);
    expect(p1.status).toBe(200);
    expect(p1.body.data).toHaveLength(2);
    expect(p1.body.nextCursor).toBeTruthy();
    const p2 = await u.c.get(`${W}/${id}/deliveries?limit=2&cursor=${encodeURIComponent(p1.body.nextCursor)}`);
    const p3 = await u.c.get(`${W}/${id}/deliveries?limit=2&cursor=${encodeURIComponent(p2.body.nextCursor)}`);
    const all = [...p1.body.data, ...p2.body.data, ...p3.body.data] as {
      id: string;
      eventId: string;
      createdAt: string;
      status: string;
      eventType: string;
    }[];
    expect(all).toHaveLength(5);
    expect(new Set(all.map((d) => d.id)).size).toBe(5);
    expect(p3.body.nextCursor).toBeNull();
    expect(all.map((d) => d.createdAt)).toEqual([...all.map((d) => d.createdAt)].sort().reverse());
    expect(all.filter((d) => d.status === 'scheduled')).toHaveLength(1); // the one that got a 500
    const retrying = all.find((d) => d.status === 'scheduled') as unknown as {
      nextAttemptAt: string;
      responseStatus: number;
      error: string;
      attempt: number;
    };
    expect(retrying).toMatchObject({ responseStatus: 500, error: 'http_error', attempt: 1 });
    expect(Date.parse(retrying.nextAttemptAt)).toBeGreaterThan(Date.now());
    expect(JSON.stringify(all)).not.toMatch(/payload|cwhs_|secret/i);

    const ev = await u.c.get(`${W}/${id}/events/${all[0]!.eventId}`);
    expect(ev.status).toBe(200);
    expect(ev.body).toMatchObject({ id: all[0]!.eventId, type: all[0]!.eventType, mode: 'test' });
    expect(ev.body.payload).toMatchObject({ id: all[0]!.eventId, object: 'event', apiVersion: '2026-11-01' });
    const hook = (await u.c.get(W)).body.data[0];
    expect(hook.lastDelivery).toMatchObject({ status: expect.stringMatching(/delivered|scheduled/) });
  });
});

describe('audit and secrets hygiene', () => {
  it('records created / updated / deleted / secret_rotated / test_sent / resent without any secret', async () => {
    const u = await signedUp(t);
    sender.reset();
    const created = await u.c.post(W, body());
    const id = created.body.webhook.id as string;
    const secret = created.body.signingSecret as string;
    expect(secret).toMatch(/^cwhs_/);
    await u.c.patch(`${W}/${id}`, { enabled: false });
    await u.c.patch(`${W}/${id}`, { enabled: true });
    const test = await u.c.post(`${W}/${id}/test`, {});
    await u.c.post(`${W}/${id}/deliveries/${test.body.delivery.id}/resend`, {});
    await reauth(u.c);
    const rotated = await u.c.post(`${W}/${id}/rotate-secret`, {});
    await u.c.del(`${W}/${id}`);
    const types = (
      await t.db.all<{ type: string }>(
        "SELECT type FROM audit_log WHERE account_id = ? AND type LIKE 'webhook.%' ORDER BY id",
        accountOf(u),
      )
    ).map((r) => r.type);
    expect(types).toEqual([
      'webhook.created',
      'webhook.updated',
      'webhook.updated',
      'webhook.test_sent',
      'webhook.resent',
      'webhook.secret_rotated',
      'webhook.deleted',
    ]);
    const dump = JSON.stringify(await t.db.all('SELECT * FROM audit_log WHERE account_id = ?', accountOf(u)));
    expect(dump).not.toContain(secret.slice(6));
    expect(dump).not.toContain((rotated.body.signingSecret as string).slice(6));
    expect((await t.app.ctx.audit.verifyChain()).ok).toBe(true);
  });

  it('real rate limits apply outside the test environment (create 20/h, rotate 10/h, test 30/h)', async () => {
    const live = await makeApp(
      { NODE_ENV: 'development', LOG_LEVEL: 'silent', COOKIE_SECURE: 'false' },
      { webhooks: { sender: new FakeSender() } },
    );
    try {
      const u = await signedUp(live);
      const id = (await u.c.post(W, body())).body.webhook.id as string;
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) statuses.push((await u.c.post(`${W}/${id}/rotate-secret`, {})).status);
      expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
      expect(statuses.slice(10)).toEqual([429, 429]);
      let last = 0;
      for (let i = 0; i < 31; i++) last = (await u.c.post(`${W}/${id}/test`, {})).status;
      expect(last).toBe(429);
    } finally {
      await live.app.close();
    }
  });
});
