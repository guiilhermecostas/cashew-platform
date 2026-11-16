import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WEBHOOK_LIMITS, WebhookEventPayloadSchema } from '@cashew/shared';
import { recordPayment } from '../src/modules/payments/payments.js';
import { approvedUser, makeApp, reauth, signedUp, type Client, type TestCtx } from './helpers.js';
import { FakeSender } from './fake-webhook-sender.js';

/**
 * Webhook logs, the retry policy of an endpoint, and test events (ADR-0027). The dispatcher is driven with a fake clock; the receiver is a fake that
 * answers whatever the test says, so every wait is exact.
 */
const sender = new FakeSender();
let t: TestCtx;
let T0 = new Date();
const at = (ms: number) => new Date(T0.getTime() + ms);
const tick = (now: Date) => t.app.webhooks.tick(now);
beforeEach(async () => {
  sender.reset();
  T0 = new Date(Date.now() + 5_000);
  t = await makeApp({}, { webhooks: { sender, dispatcher: { random: () => 0.5, perEndpointConcurrency: 50 } } });
});
afterEach(async () => {
  await t.app.close();
});

const W = '/api/developers/webhooks';
const ALL = ['payment.succeeded', 'payment.failed', 'payment.refunded', 'payout.paid', 'payout.failed'];
async function addHook(c: Client, over: Record<string, unknown> = {}) {
  const r = await c.post(W, { url: 'https://hooks.example.com/cashew', events: ALL, mode: 'test', ...over });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return { id: r.body.webhook.id as string, secret: r.body.signingSecret as string, webhook: r.body.webhook };
}
const pay = (accountId: string, mode: 'test' | 'live' = 'test') =>
  recordPayment(t.app.ctx, { accountId, mode, amount: 5_000, currency: 'USD', outcome: 'succeeded', customerEmail: 'buyer@example.com' });
const deliveries = (hookId: string) =>
  t.db.all<{ id: string; status: string; attempt: number; max_attempts: number; next_attempt_at: string | null; error: string | null }>(
    'SELECT id, status, attempt, max_attempts, next_attempt_at, error FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at, id',
    hookId,
  );
const attempts = (deliveryId: string) =>
  t.db.all<Record<string, unknown>>('SELECT * FROM webhook_attempts WHERE delivery_id = ? ORDER BY attempt', deliveryId);
const fail500 =
  (body = 'boom') =>
  () => ({ status: 500, response: { contentType: 'text/plain', location: null, body, truncated: false } });

describe('the retry policy of an endpoint', () => {
  it('every endpoint has the policy it always had until it is changed: 8 attempts, the progressive schedule', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    expect(h.webhook.retry).toEqual({ maxAttempts: 8, delaySeconds: null });
    expect((await u.c.get(`${W}?mode=test`)).body.data[0].retry).toEqual({ maxAttempts: 8, delaySeconds: null });
  });

  it('can be chosen when the endpoint is created and changed later; both are audited', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c, { retry: { maxAttempts: 3, delaySeconds: 30 } });
    expect(h.webhook.retry).toEqual({ maxAttempts: 3, delaySeconds: 30 });
    const p = await u.c.patch(`${W}/${h.id}`, { retry: { maxAttempts: 5, delaySeconds: 900 } });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.retry).toEqual({ maxAttempts: 5, delaySeconds: 900 });
    expect(p.body.enabled).toBe(true); // changing the retries does not touch the switch
    const back = await u.c.patch(`${W}/${h.id}`, { retry: { maxAttempts: 8, delaySeconds: null } });
    expect(back.body.retry).toEqual({ maxAttempts: 8, delaySeconds: null });
    const audit = await t.db.all<{ meta: string }>("SELECT meta FROM audit_log WHERE type = 'webhook.updated' ORDER BY id");
    expect(JSON.parse(audit[0]!.meta)).toMatchObject({ webhookId: h.id, retry: { maxAttempts: 5, delaySeconds: 900 } });
  });

  it('refuses what is out of bounds: no wait under 30 seconds or over 24 hours, 1 to 8 attempts, no unknown fields, no empty change', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    const bad = (retry: unknown) => u.c.patch(`${W}/${h.id}`, { retry });
    for (const retry of [
      { maxAttempts: 0, delaySeconds: null },
      { maxAttempts: 9, delaySeconds: null },
      { maxAttempts: 2.5, delaySeconds: null },
      { maxAttempts: 3, delaySeconds: 29 },
      { maxAttempts: 3, delaySeconds: 0 },
      { maxAttempts: 3, delaySeconds: 86_401 },
      { maxAttempts: 3, delaySeconds: '30' },
      { maxAttempts: 3 },
      { maxAttempts: 3, delaySeconds: 30, extra: 1 },
    ])
      expect((await bad(retry)).status, JSON.stringify(retry)).toBe(400);
    expect((await u.c.patch(`${W}/${h.id}`, {})).status).toBe(400);
    expect((await u.c.post(W, { url: 'https://h.example.com/x', events: ALL, retry: { maxAttempts: 3, delaySeconds: 10 } })).status).toBe(
      400,
    );
    expect((await u.c.get(`${W}?mode=test`)).body.data[0].retry).toEqual({ maxAttempts: 8, delaySeconds: null }); // nothing was changed
  });

  it('the database refuses the same values even if the application did not (CHECK constraints)', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    const bad: [number, number | null][] = [
      [0, null],
      [9, null],
      [3, 29],
      [3, 86_401],
    ];
    for (const [a, d] of bad)
      await expect(
        t.db.run('UPDATE webhooks SET retry_max_attempts = ?, retry_delay_seconds = ? WHERE id = ?', a, d, h.id),
      ).rejects.toMatchObject({ code: '23514' });
    await t.db.run('UPDATE webhooks SET retry_max_attempts = 1, retry_delay_seconds = 30 WHERE id = ?', h.id);
  });

  it('a fixed wait of 30 seconds retries after exactly 30 seconds, and stops after the chosen number of attempts', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c, { retry: { maxAttempts: 3, delaySeconds: 30 } });
    sender.handler = fail500();
    await pay(u.session.account.id);
    expect((await deliveries(h.id))[0]!.max_attempts).toBe(3); // the endpoint's number is what the delivery is created with

    expect(await tick(at(0))).toBe(1);
    let d = (await deliveries(h.id))[0]!;
    expect(d).toMatchObject({ status: 'scheduled', attempt: 1 });
    expect(Date.parse(d.next_attempt_at!)).toBe(at(30_000).getTime()); // exactly 30 s, no jitter on a wait the merchant chose
    expect(await tick(at(29_000))).toBe(0); // not yet
    expect(await tick(at(30_000))).toBe(1);
    d = (await deliveries(h.id))[0]!;
    expect(d).toMatchObject({ status: 'scheduled', attempt: 2 });
    expect(Date.parse(d.next_attempt_at!)).toBe(at(60_000).getTime());
    expect(await tick(at(60_000))).toBe(1);
    d = (await deliveries(h.id))[0]!;
    expect(d).toMatchObject({ status: 'failed', attempt: 3, next_attempt_at: null }); // the third was the last
    expect(await tick(at(3_600_000))).toBe(0);
    expect(sender.calls).toHaveLength(3);
  });

  it('1 attempt means never retry', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c, { retry: { maxAttempts: 1, delaySeconds: null } });
    sender.handler = fail500();
    await pay(u.session.account.id);
    await tick(at(0));
    expect((await deliveries(h.id))[0]).toMatchObject({ status: 'failed', attempt: 1 });
    expect(await tick(at(86_400_000))).toBe(0);
  });

  it('the progressive schedule is untouched: 1 minute after the first failure, then 5 minutes', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    sender.handler = fail500();
    await pay(u.session.account.id);
    await tick(at(0));
    expect(Date.parse((await deliveries(h.id))[0]!.next_attempt_at!)).toBe(at(60_000).getTime()); // random() = 0.5 → no jitter
    await tick(at(60_000));
    expect(Date.parse((await deliveries(h.id))[0]!.next_attempt_at!)).toBe(at(60_000 + 300_000).getTime());
  });

  it('a change applies to what is waiting: a new wait is used from the next retry, and fewer attempts end a delivery sooner', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    sender.handler = fail500();
    await pay(u.session.account.id);
    await tick(at(0)); // fails; next in 60 s on the progressive schedule
    await u.c.patch(`${W}/${h.id}`, { retry: { maxAttempts: 2, delaySeconds: 30 } });
    await tick(at(60_000)); // attempt 2 fails: the endpoint now allows 2, so this is the last
    expect((await deliveries(h.id))[0]).toMatchObject({ status: 'failed', attempt: 2 });
    // raising the number later reaches the deliveries created from then on
    await u.c.patch(`${W}/${h.id}`, { retry: { maxAttempts: 6, delaySeconds: 30 } });
    await pay(u.session.account.id);
    expect((await deliveries(h.id)).at(-1)!.max_attempts).toBe(6);
  });

  it("a resend uses the endpoint's current attempts; a test event is always a single attempt", async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c, { retry: { maxAttempts: 4, delaySeconds: 60 } });
    await pay(u.session.account.id);
    await tick(at(0));
    const first = (await deliveries(h.id))[0]!;
    const r = await u.c.post(`${W}/${h.id}/deliveries/${first.id}/resend`);
    expect(r.status).toBe(200);
    expect((await deliveries(h.id)).map((d) => d.max_attempts)).toEqual([4, 4]);
    const test = await u.c.post(`${W}/${h.id}/test`, {});
    expect((await deliveries(h.id)).at(-1)!.max_attempts).toBe(1);
    expect(test.status).toBe(200);
  });
});

describe('the log of attempts (the eye)', () => {
  it('records EVERY attempt with what the server answered, oldest first, and the delivery detail shows the request and all of them', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c, { retry: { maxAttempts: 3, delaySeconds: 30 } });
    sender.handler = (_req, n) =>
      n === 1
        ? {
            status: 500,
            durationMs: 41,
            response: { contentType: 'application/json', location: null, body: '{"error":"database unavailable"}', truncated: false },
          }
        : n === 2
          ? { status: null, error: 'timeout', durationMs: 10_000 }
          : { status: 200, durationMs: 18, response: { contentType: 'text/plain', location: null, body: 'received', truncated: false } };
    await pay(u.session.account.id);
    await tick(at(0));
    await tick(at(30_000));
    await tick(at(60_000));
    const d = (await deliveries(h.id))[0]!;
    expect(d).toMatchObject({ status: 'delivered', attempt: 3 });

    const detail = await u.c.get(`${W}/${h.id}/deliveries/${d.id}`);
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(detail.body.delivery).toMatchObject({ id: d.id, status: 'delivered', attempt: 3, eventType: 'payment.succeeded' });
    expect(detail.body.attempts.map((a: { attempt: number }) => a.attempt)).toEqual([1, 2, 3]);
    expect(detail.body.attempts[0]).toMatchObject({
      attempt: 1,
      responseStatus: 500,
      durationMs: 41,
      error: 'http_error',
      response: { contentType: 'application/json', body: '{"error":"database unavailable"}', truncated: false },
    });
    expect(detail.body.attempts[1]).toMatchObject({ attempt: 2, responseStatus: null, error: 'timeout', response: null }); // no answer, no response
    expect(detail.body.attempts[2]).toMatchObject({ attempt: 3, responseStatus: 200, error: null, response: { body: 'received' } });
    expect(Date.parse(detail.body.attempts[1].at)).toBe(at(30_000).getTime());
    // the request: URL, headers (the signature only as a shape), the exact event
    expect(detail.body.request).toMatchObject({ method: 'POST', url: 'https://hooks.example.com/cashew' });
    expect(detail.body.request.headers).toMatchObject({
      'Content-Type': 'application/json',
      'Cash.ew-Event-Type': 'payment.succeeded',
      'Cash.ew-Delivery-Attempt': '3',
    });
    expect(detail.body.request.headers['Cash.ew-Signature']).toBe('t=<timestamp>,v1=<signature>');
    expect(WebhookEventPayloadSchema.parse(detail.body.request.body)).toMatchObject({ type: 'payment.succeeded', mode: 'test' });
    // the secret never appears, nor a real signature
    expect(JSON.stringify(detail.body)).not.toContain(h.secret);
    expect(JSON.stringify(detail.body)).not.toMatch(/v1=[0-9a-f]{16,}/);
  });

  it("stores an HTML or script answer as the text it is, byte for byte (the screen shows it as text), and a redirect's Location", async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    const xss = '<script>alert(document.cookie)</script><img src=x onerror=alert(1)>';
    sender.handler = () => ({
      status: 302,
      response: { contentType: 'text/html', location: 'http://example.com/hook', body: xss, truncated: false },
    });
    await pay(u.session.account.id);
    await tick(at(0));
    const d = (await deliveries(h.id))[0]!;
    const detail = (await u.c.get(`${W}/${h.id}/deliveries/${d.id}`)).body;
    expect(detail.attempts[0]).toMatchObject({
      responseStatus: 302,
      error: 'redirect_not_followed',
      response: { location: 'http://example.com/hook', body: xss },
    });
    const res = await t.app.inject({ method: 'GET', url: `${W}/${h.id}/deliveries/${d.id}`, headers: { cookie: u.c.cookie! } });
    expect(res.headers['content-type']).toMatch(/^application\/json/); // never served as a page
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('the log is an append-only table: the application role cannot change or delete a row; it goes with its delivery', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    sender.handler = fail500();
    await pay(u.session.account.id);
    await tick(at(0));
    const d = (await deliveries(h.id))[0]!;
    expect(await attempts(d.id)).toHaveLength(1);
    await expect(t.db.run("UPDATE webhook_attempts SET response_body = 'x' WHERE delivery_id = ?", d.id)).rejects.toMatchObject({
      code: '42501',
    });
    await expect(t.db.run('DELETE FROM webhook_attempts WHERE delivery_id = ?', d.id)).rejects.toMatchObject({ code: '42501' });
    // the body column is bounded by the database too
    await expect(
      t.admin.run(
        "INSERT INTO webhook_attempts (id, delivery_id, attempt, at, response_body) VALUES ('att_x', ?, 9, ?, ?)",
        d.id,
        new Date().toISOString(),
        'x'.repeat(WEBHOOK_LIMITS.responseBodyMaxChars + 1),
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await u.c.del(`${W}/${h.id}`); // deleting the endpoint removes deliveries and with them the log
    expect(await attempts(d.id)).toHaveLength(0);
  });

  it('retention removes old events, and with them their deliveries and attempts', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    sender.handler = fail500();
    await pay(u.session.account.id);
    await tick(at(0));
    const d = (await deliveries(h.id))[0]!;
    await t.admin.run('UPDATE webhook_events SET created_at = ?', new Date(Date.now() - 31 * 86_400_000).toISOString());
    expect(await t.app.webhooks.purge()).toBe(1);
    expect(await attempts(d.id)).toHaveLength(0);
  });

  it('is private: another account, another endpoint or a bad id is "not found"', async () => {
    const a = await approvedUser(t);
    const b = await signedUp(t);
    const ha = await addHook(a.c);
    const hb = await addHook(a.c, { url: 'https://other.example.com/x' });
    await pay(a.session.account.id);
    await tick(at(0));
    const d = (await deliveries(ha.id))[0]!;
    expect((await a.c.get(`${W}/${ha.id}/deliveries/${d.id}`)).status).toBe(200);
    expect((await b.c.get(`${W}/${ha.id}/deliveries/${d.id}`)).status).toBe(404); // another account
    expect((await a.c.get(`${W}/${hb.id}/deliveries/${d.id}`)).status).toBe(404); // another endpoint of the same account
    expect((await a.c.get(`${W}/${ha.id}/deliveries/dlv_nope`)).status).toBe(404);
    expect((await a.c.get(`${W}/${ha.id}/deliveries/${encodeURIComponent("x' OR '1'='1")}`)).status).toBe(404);
    expect((await (await signedUp(t)).c.get(`${W}/${ha.id}/deliveries/${d.id}`)).status).toBe(404);
  });

  it('filters the list by status and by event type, and refuses anything else', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c, { retry: { maxAttempts: 1, delaySeconds: null } });
    sender.handler = (_r, n) => (n === 1 ? fail500()() : { status: 200 });
    await pay(u.session.account.id);
    await tick(at(0)); // failed
    await pay(u.session.account.id);
    await tick(at(1)); // delivered
    await u.c.post(`${W}/${h.id}/test`, {});
    const all = (await u.c.get(`${W}/${h.id}/deliveries?limit=50`)).body.data;
    expect(all).toHaveLength(3);
    const only = async (q: string) => (await u.c.get(`${W}/${h.id}/deliveries?${q}`)).body.data as { status: string; eventType: string }[];
    expect((await only('status=failed')).map((d) => d.status)).toEqual(['failed']);
    expect((await only('status=delivered')).every((d) => d.status === 'delivered')).toBe(true);
    expect((await only('status=delivered')).length).toBe(2);
    expect((await only('type=webhook.test')).map((d) => d.eventType)).toEqual(['webhook.test']);
    expect((await only('type=payment.succeeded&status=failed')).length).toBe(1);
    expect((await u.c.get(`${W}/${h.id}/deliveries?status=nope`)).status).toBe(400);
    expect((await u.c.get(`${W}/${h.id}/deliveries?type=payment.nope`)).status).toBe(400);
    // paging keeps the filter
    const page1 = (await u.c.get(`${W}/${h.id}/deliveries?status=delivered&limit=1`)).body;
    expect(page1.data).toHaveLength(1);
    const page2 = (await u.c.get(`${W}/${h.id}/deliveries?status=delivered&limit=1&cursor=${encodeURIComponent(page1.nextCursor)}`)).body;
    expect(page2.data).toHaveLength(1);
    expect(page2.data[0].id).not.toBe(page1.data[0].id);
  });
});

describe('test events', () => {
  it('the connection test is a single signed attempt, flagged simulated, and its answer is logged', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    sender.handler = () => ({
      status: 200,
      response: { contentType: 'application/json', location: null, body: '{"ok":true}', truncated: false },
    });
    const r = await u.c.post(`${W}/${h.id}/test`, {});
    expect(r.status).toBe(200);
    expect(r.body.delivery).toMatchObject({ eventType: 'webhook.test', status: 'delivered', maxAttempts: 1 });
    const sent = JSON.parse(sender.calls[0]!.body);
    expect(sent).toMatchObject({ type: 'webhook.test', simulated: true, data: { object: { object: 'webhook_test' } } });
    expect(sender.calls[0]!.headers['Cash.ew-Signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    const detail = (await u.c.get(`${W}/${h.id}/deliveries/${r.body.delivery.id}`)).body;
    expect(detail.attempts[0].response.body).toBe('{"ok":true}');
  });

  it('a sample of each real event is the real shape, marked simulated and obviously not real, single attempt', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    for (const type of ALL) {
      sender.reset();
      const r = await u.c.post(`${W}/${h.id}/test`, { type });
      expect(r.status, `${type} ${JSON.stringify(r.body)}`).toBe(200);
      expect(r.body.delivery).toMatchObject({ eventType: type, status: 'delivered', maxAttempts: 1 });
      const sent = WebhookEventPayloadSchema.parse(JSON.parse(sender.calls[0]!.body)); // the SAME schema as a real event
      expect(sent.type).toBe(type);
      expect(sent.mode).toBe('test');
      expect(JSON.parse(sender.calls[0]!.body).simulated).toBe(true);
      expect(sender.calls[0]!.headers['Cash.ew-Event-Type']).toBe(type);
      const obj = JSON.stringify((sent.data as { object: unknown }).object);
      expect(obj).toContain('sample'); // identifiers and text say so
      expect(obj).not.toMatch(/stripe|eagle/i); // the processor is never named
    }
    // they are not real: nothing was booked
    expect(Number((await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM payments'))!.n)).toBe(0);
    expect(Number((await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM ledger_entries'))!.n)).toBe(0);
  });

  it('a sample payment event differs from a real one only by being flagged: same fields', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    await pay(u.session.account.id);
    await tick(at(0));
    const real = JSON.parse(sender.calls[0]!.body);
    sender.reset();
    await u.c.post(`${W}/${h.id}/test`, { type: 'payment.succeeded' });
    const sample = JSON.parse(sender.calls[0]!.body);
    expect(Object.keys(sample).sort()).toEqual([...Object.keys(real), 'simulated'].sort());
    expect(Object.keys(sample.data.object).sort()).toEqual(Object.keys(real.data.object).sort());
    expect(real.simulated).toBeUndefined(); // a real event is never flagged
  });

  it('samples go to test-mode endpoints only; a live endpoint gets the connection test and nothing that looks like money', async () => {
    const u = await approvedUser(t);
    await reauth(u.c);
    const live = await addHook(u.c, { mode: 'live' });
    for (const type of ALL) {
      const r = await u.c.post(`${W}/${live.id}/test`, { type });
      expect(r.status, type).toBe(409);
      expect(r.body.error.message).toMatch(/test-mode/i);
    }
    expect(sender.calls).toHaveLength(0);
    expect((await u.c.post(`${W}/${live.id}/test`, {})).status).toBe(200); // the connection test is fine on a live endpoint
    expect((await u.c.post(`${W}/${live.id}/test`, { type: 'webhook.test' })).status).toBe(200);
  });

  it("refuses unknown types and extra fields; another account's endpoint does not exist", async () => {
    const a = await approvedUser(t);
    const b = await signedUp(t);
    const h = await addHook(a.c);
    expect((await a.c.post(`${W}/${h.id}/test`, { type: 'payment.exploded' })).status).toBe(400);
    expect((await a.c.post(`${W}/${h.id}/test`, { type: 'payment.succeeded', url: 'https://evil.example.com' })).status).toBe(400);
    expect((await b.c.post(`${W}/${h.id}/test`, { type: 'payment.succeeded' })).status).toBe(404);
    expect(sender.calls).toHaveLength(0);
  });

  it('a failing test event never counts towards switching the endpoint off, and a successful one does not reset the count; they work on a disabled endpoint', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c, { retry: { maxAttempts: 1, delaySeconds: null } });
    sender.handler = fail500();
    for (let i = 0; i < WEBHOOK_LIMITS.autoDisableAfter + 2; i++)
      expect((await u.c.post(`${W}/${h.id}/test`, { type: 'payment.failed' })).body.delivery.status).toBe('failed');
    expect((await u.c.get(`${W}?mode=test`)).body.data[0]).toMatchObject({ enabled: true, consecutiveFailures: 0 });
    // two REAL failures, then a successful sample: the count stays at 2
    await pay(u.session.account.id);
    await pay(u.session.account.id);
    await tick(at(0));
    expect((await u.c.get(`${W}?mode=test`)).body.data[0].consecutiveFailures).toBe(2);
    sender.handler = () => ({ status: 200 });
    await u.c.post(`${W}/${h.id}/test`, { type: 'payment.succeeded' });
    expect((await u.c.get(`${W}?mode=test`)).body.data[0].consecutiveFailures).toBe(2);
    // disabled endpoint: a sample still goes out
    await u.c.patch(`${W}/${h.id}`, { enabled: false });
    sender.reset();
    const r = await u.c.post(`${W}/${h.id}/test`, { type: 'payout.paid' });
    expect(r.body.delivery.status).toBe('delivered');
    expect(sender.calls).toHaveLength(1);
  });

  it('a resend of a sample is still a flagged single attempt', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    sender.handler = fail500();
    const r = await u.c.post(`${W}/${h.id}/test`, { type: 'payment.succeeded' });
    const again = await u.c.post(`${W}/${h.id}/deliveries/${r.body.delivery.id}/resend`);
    expect(again.body.delivery).toMatchObject({ maxAttempts: 1, status: 'failed' });
    expect(JSON.parse(sender.calls[1]!.body).simulated).toBe(true);
    expect(sender.calls[1]!.body).toBe(sender.calls[0]!.body); // the same event, byte for byte
  });
});

describe('migration 0016_webhook_logs', () => {
  it('is idempotent, keeps the old defaults for existing endpoints, and has the table locked down like the others', async () => {
    const { migrations } = await import('../src/db/migrations/index.js');
    const m = migrations.find((x) => x.id === '0016_webhook_logs')!;
    await t.admin.script(m.sql);
    await t.admin.script(m.sql);
    const u = await approvedUser(t);
    await t.admin.run(
      "INSERT INTO webhooks (id, account_id, url, events, secret_enc, enabled, mode, created_at) VALUES ('whk_old', ?, 'https://old.example.com/x', '[]', 'x', 1, 'test', ?)",
      u.session.account.id,
      new Date().toISOString(),
    ); // a row written the way the code did before this migration (no retry columns)
    expect(await t.db.one('SELECT retry_max_attempts, retry_delay_seconds FROM webhooks WHERE id = ?', 'whk_old')).toEqual({
      retry_max_attempts: 8,
      retry_delay_seconds: null,
    });
    const rls = await t.admin.one<{ relrowsecurity: boolean }>("SELECT relrowsecurity FROM pg_class WHERE relname = 'webhook_attempts'");
    expect(rls!.relrowsecurity).toBe(true);
    const grants = await t.admin.all<{ grantee: string; privilege_type: string }>(
      "SELECT grantee, privilege_type FROM information_schema.role_table_grants WHERE table_name = 'webhook_attempts' AND grantee IN ('anon','authenticated','service_role','PUBLIC','cashew_app')",
    );
    expect(grants.filter((g) => g.grantee !== 'cashew_app')).toEqual([]);
    expect(grants.map((g) => g.privilege_type).sort()).toEqual(['INSERT', 'SELECT']);
  });
});
