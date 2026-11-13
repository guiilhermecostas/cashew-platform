import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WEBHOOK_API_VERSION, WEBHOOK_LIMITS, WebhookEventPayloadSchema, type WebhookEventPayload } from '@cashew/shared';
import { WebhookDispatcher } from '../src/modules/webhooks/dispatcher.js';
import { HOOK_COLUMNS, hookDto, type HookRow } from '../src/modules/webhooks/dto.js';
import { parseSignatureHeader, verifySignature } from '../src/modules/webhooks/signing.js';
import { recordPayment } from '../src/modules/payments/payments.js';
import { syncPayoutStatuses } from '../src/modules/payments/payouts.js';
import { applyPaymentSucceeded } from '../src/modules/checkout/service.js';
import {
  ApiClient,
  ORIGIN,
  addLedger,
  approvedUser,
  createApiKey,
  makeApp,
  reauth,
  signedUp,
  type Client,
  type TestCtx,
} from './helpers.js';
import { FakeSender } from './fake-webhook-sender.js';

const sender = new FakeSender();
let t: TestCtx;
const ctx = () => t.app.ctx;
/** A fake clock that starts just after the real one: deliveries are created "now", so they are due at T0 and later. */
let T0 = new Date();
const at = (ms: number) => new Date(T0.getTime() + ms);
const tick = (now: Date) => t.app.webhooks.tick(now);

// Every test gets its own database and dispatcher: ticks look at ALL due deliveries, so tests must not share any.
beforeEach(async () => {
  sender.reset();
  T0 = new Date(Date.now() + 5_000);
  t = await makeApp({}, { webhooks: { sender, dispatcher: { random: () => 0.5, perEndpointConcurrency: 50 } } });
});
afterEach(async () => {
  await t.app.close();
});

const URL_A = 'https://hooks.example.com/cashew';
const ALL = ['payment.succeeded', 'payment.failed', 'payment.refunded', 'payout.paid', 'payout.failed'];
async function addHook(c: Client, over: Record<string, unknown> = {}) {
  const r = await c.post('/api/developers/webhooks', { url: URL_A, events: ALL, mode: 'test', ...over });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return { id: r.body.webhook.id as string, secret: r.body.signingSecret as string };
}
const pay = (accountId: string, outcome: 'succeeded' | 'failed' = 'succeeded', mode: 'test' | 'live' = 'test') =>
  recordPayment(ctx(), { accountId, mode, amount: 5_000, currency: 'USD', outcome, customerEmail: 'buyer@example.com' });
const count = async (sql: string, ...p: string[]) => Number((await t.db.one<{ n: number }>(sql, ...p))!.n);
const deliveriesOf = (hookId: string) =>
  t.db.all<{
    id: string;
    status: string;
    attempt: number;
    next_attempt_at: string | null;
    error: string | null;
    response_status: number | null;
  }>(
    'SELECT id, status, attempt, next_attempt_at, error, response_status FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at, id',
    hookId,
  );
const accountOf = (u: { session: { account: { id: string } } }) => u.session.account.id;

describe('emission is transactional and precisely targeted', () => {
  it('a success creates exactly one event and one delivery per subscribed, enabled endpoint of the same account and mode', async () => {
    const a = await approvedUser(t);
    const b = await signedUp(t);
    const h1 = await addHook(a.c);
    const h2 = await addHook(a.c, { events: ['payout.paid'] }); // not subscribed to payments
    const h3 = await addHook(a.c);
    await a.c.patch(`/api/developers/webhooks/${h3.id}`, { enabled: false }); // disabled
    await reauth(a.c);
    const live = await addHook(a.c, { mode: 'live' }); // other mode
    const other = await addHook(b.c); // other account

    await pay(accountOf(a));
    expect(await count('SELECT COUNT(*) AS n FROM webhook_events')).toBe(1);
    expect(await deliveriesOf(h1.id)).toHaveLength(1);
    for (const h of [h2, h3, live, other]) expect(await deliveriesOf(h.id), h.id).toHaveLength(0);

    const ev = (await t.db.one<{ type: string; mode: string; account_id: string; payload: string }>('SELECT * FROM webhook_events'))!;
    expect(ev).toMatchObject({ type: 'payment.succeeded', mode: 'test', account_id: accountOf(a) });
    const parsed = WebhookEventPayloadSchema.parse(JSON.parse(ev.payload));
    expect(parsed).toMatchObject({ object: 'event', apiVersion: WEBHOOK_API_VERSION, mode: 'test', type: 'payment.succeeded' });
    expect(parsed.id).toMatch(/^evt_/);

    await pay(accountOf(a), 'succeeded', 'live'); // a live payment reaches only the live endpoint
    expect(await deliveriesOf(live.id)).toHaveLength(1);
    expect(await deliveriesOf(h1.id)).toHaveLength(1);
  });

  it('nothing is announced for work that is rolled back', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await expect(
      ctx().db.tx(async () => {
        await pay(accountOf(u));
        throw new Error('later step failed');
      }),
    ).rejects.toThrow('later step failed');
    expect(await count('SELECT COUNT(*) AS n FROM payments WHERE account_id = ?', accountOf(u))).toBe(0);
    expect(await deliveriesOf(h.id)).toHaveLength(0);
    expect(await count('SELECT COUNT(*) AS n FROM webhook_events WHERE account_id = ?', accountOf(u))).toBe(0);
  });

  it('payment.failed, payment.refunded and payout.* carry the documented objects', async () => {
    const u = await signedUp(t);
    await addHook(u.c);
    const failed = await pay(accountOf(u), 'failed');
    const ok = await pay(accountOf(u));
    expect((await u.c.post(`/api/payments/${ok.id}/refund`, {})).status).toBe(200); // simulated full refund
    await addLedger(t, accountOf(u), 'test', 'USD', 100_000);
    const po = (await u.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 })).body;
    await syncPayoutStatuses(ctx(), accountOf(u), new Date(Date.now() + 3_600_000));

    const events = (
      await t.db.all<{ payload: string }>('SELECT payload FROM webhook_events WHERE account_id = ? ORDER BY created_at, ctid', accountOf(u))
    ).map((r) => WebhookEventPayloadSchema.parse(JSON.parse(r.payload)));
    expect(events.map((e) => e.type)).toEqual(['payment.failed', 'payment.succeeded', 'payment.refunded', 'payout.paid']);
    const [f, s, r, p] = events as [WebhookEventPayload, WebhookEventPayload, WebhookEventPayload, WebhookEventPayload];
    expect(f.data.object).toMatchObject({ id: failed.id, object: 'payment_session', status: 'failed', failureCode: expect.any(String) });
    expect(s.data.object).toMatchObject({
      id: ok.id,
      object: 'payment_session',
      status: 'succeeded',
      amount: 5_000,
      currency: 'USD',
      failureCode: null,
    });
    expect(r.data.object).toMatchObject({ object: 'refund', paymentId: ok.id, amount: 5_000, totalRefunded: 5_000, fullyRefunded: true });
    expect(p.data.object).toMatchObject({ object: 'payout', id: po.id, status: 'paid', amount: 10_000 });
  });

  it('a payout announces itself once, when it reaches paid (also from the background sync)', async () => {
    const u = await signedUp(t);
    await addHook(u.c, { events: ['payout.paid'] });
    await addLedger(t, accountOf(u), 'test', 'USD', 100_000);
    await u.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 });
    const sweep = (ms: number) => syncPayoutStatuses(ctx(), accountOf(u), new Date(Date.now() + ms));
    await sweep(30_000); // in transit: nothing yet
    expect(await count('SELECT COUNT(*) AS n FROM webhook_events WHERE account_id = ?', accountOf(u))).toBe(0);
    await sweep(120_000);
    await sweep(130_000);
    expect(await count("SELECT COUNT(*) AS n FROM webhook_events WHERE account_id = ? AND type = 'payout.paid'", accountOf(u))).toBe(1);
  });

  it('replayed provider events and repeated confirmations do not emit twice', async () => {
    const u = await approvedUser(t);
    const h = await addHook(u.c);
    const api = new ApiClient(t.app, await createApiKey(u.c, 'test'));
    const id = (await api.post('/v1/payment-sessions', { amount: 2_500, currency: 'usd' })).body.id as string;
    const confirm = () =>
      new ApiClient(t.app, null).post(`/api/checkout/${id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN });
    expect((await confirm()).status).toBe(200);
    expect((await confirm()).status).toBe(409); // already paid: the second confirmation changes nothing
    const s = (await t.db.one<{ provider: 'sandbox'; provider_ref: string }>(
      'SELECT provider, provider_ref FROM checkout_sessions WHERE id = ?',
      id,
    ))!;
    const ev = {
      provider: s.provider,
      providerRef: s.provider_ref,
      mode: 'test' as const,
      amount: 2_500,
      currency: 'USD',
      eventId: 'evt_provider_1',
    };
    expect(await applyPaymentSucceeded(ctx(), ev)).toBe('noop'); // already succeeded
    expect(await applyPaymentSucceeded(ctx(), ev)).toBe('duplicate'); // provider event id seen before
    expect((await deliveriesOf(h.id)).filter((d) => d.id)).toHaveLength(1);
    // a partial refund through the public API announces itself too, with the refund id the API returned
    const refund = await api.post(`/v1/payment-sessions/${id}/refunds`, { amount: 1_000 });
    expect(refund.status).toBe(201);
    const refunded = (
      await t.db.all<{ payload: string }>(
        "SELECT payload FROM webhook_events WHERE type = 'payment.refunded' AND account_id = ?",
        accountOf(u),
      )
    ).map((r) => JSON.parse(r.payload) as WebhookEventPayload);
    expect(refunded).toHaveLength(1);
    expect(refunded[0]!.data.object).toMatchObject({ id: refund.body.id, amount: 1_000, totalRefunded: 1_000, fullyRefunded: false });
  });

  it('events never contain processor vocabulary', async () => {
    const u = await approvedUser(t);
    await addHook(u.c);
    const api = new ApiClient(t.app, await createApiKey(u.c, 'test'));
    const id = (await api.post('/v1/payment-sessions', { amount: 2_500, currency: 'usd', metadata: { order: '7' } })).body.id as string;
    await new ApiClient(t.app, null).post(`/api/checkout/${id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN });
    await api.post(`/v1/payment-sessions/${id}/refunds`, {});
    const all = (await t.db.all<{ payload: string }>('SELECT payload FROM webhook_events WHERE account_id = ?', accountOf(u)))
      .map((r) => r.payload)
      .join('\n');
    expect(all).toContain('"order":"7"');
    expect(all).not.toMatch(
      /stripe|payment[_ ]?intent|\bpi_[A-Za-z0-9]|_secret_|\bpk_(test|live)_|publishable|clientSecret|client_secret|gateway|whsec_/i,
    );
  });
});

describe('delivery', () => {
  it('sends a signed request that a receiver can verify with the documented algorithm', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await pay(accountOf(u));
    expect(await tick(T0)).toBe(1);
    expect(sender.calls).toHaveLength(1);
    const req = sender.calls[0]!;
    const event = JSON.parse(req.body) as WebhookEventPayload;
    expect(req.url).toBe(URL_A);
    expect(req.headers).toMatchObject({
      'Content-Type': 'application/json',
      'User-Agent': 'Cash.ew-Webhooks/1.0',
      'Cash.ew-Event-Id': event.id,
      'Cash.ew-Event-Type': 'payment.succeeded',
      'Cash.ew-Delivery-Attempt': '1',
    });
    const header = req.headers['Cash.ew-Signature']!;
    expect(parseSignatureHeader(header)).toMatchObject({ timestamp: Math.floor(T0.getTime() / 1000) });
    expect(verifySignature(header, h.secret, req.body, Math.floor(T0.getTime() / 1000))).toBe('ok');
    expect(verifySignature(header, h.secret, `${req.body} `, Math.floor(T0.getTime() / 1000))).toBe('mismatch');
    expect(JSON.stringify(req.headers)).not.toContain(h.secret); // the secret itself is never sent

    const d = (await deliveriesOf(h.id))[0]!;
    expect(d).toMatchObject({ status: 'delivered', attempt: 1, response_status: 200, error: null, next_attempt_at: null });
    expect(await tick(at(1_000))).toBe(0); // delivered work is never sent again
  });

  it('retries with the documented backoff and gives up after the last attempt', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await pay(accountOf(u));
    sender.handler = () => ({ status: 500 });
    let now = T0;
    const delays = WEBHOOK_LIMITS.retryDelaysSeconds;
    expect(delays).toEqual([60, 300, 1800, 7200, 21600, 43200, 86400]);
    for (let attempt = 1; attempt <= WEBHOOK_LIMITS.maxAttempts; attempt++) {
      if (attempt > 1) expect(await tick(at(now.getTime() - T0.getTime() - 1))).toBe(0); // not due one millisecond early
      expect(await tick(now)).toBe(1);
      const d = (await deliveriesOf(h.id))[0]!;
      expect(d.attempt).toBe(attempt);
      expect(sender.calls.at(-1)!.headers['Cash.ew-Delivery-Attempt']).toBe(String(attempt));
      if (attempt < WEBHOOK_LIMITS.maxAttempts) {
        expect(d).toMatchObject({ status: 'scheduled', error: 'http_error', response_status: 500 });
        expect(Date.parse(d.next_attempt_at!) - now.getTime()).toBe(delays[attempt - 1]! * 1000);
        now = new Date(d.next_attempt_at!);
      } else expect(d).toMatchObject({ status: 'failed', next_attempt_at: null, error: 'http_error' });
    }
    expect(sender.calls).toHaveLength(8);
    expect(await tick(new Date(now.getTime() + 10 * 86_400_000))).toBe(0);
    // each retry signs with a fresh timestamp but the body (and event id) never changes
    expect(new Set(sender.calls.map((c) => c.body)).size).toBe(1);
    const stamps = sender.calls.map((c) => parseSignatureHeader(c.headers['Cash.ew-Signature'])!.timestamp);
    expect(new Set(stamps).size).toBe(8);
  });

  it('jitter stays within ±10% of the schedule', () => {
    const lo = new WebhookDispatcher(ctx(), { random: () => 0 });
    const hi = new WebhookDispatcher(ctx(), { random: () => 0.999999 });
    expect(lo.retryDelayMs(1)).toBe(54_000);
    expect(hi.retryDelayMs(1)).toBeGreaterThanOrEqual(65_990);
    expect(hi.retryDelayMs(1)).toBeLessThanOrEqual(66_000);
    expect(lo.retryDelayMs(7)).toBe(77_760_000);
  });

  it('only 2xx counts as delivered; 3xx is never followed and is a failure; 4xx/5xx and network errors are failures with fixed codes', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    const outcomes: [Record<string, unknown>, string, string | null][] = [
      [{ status: 200 }, 'delivered', null],
      [{ status: 204 }, 'delivered', null],
      [{ status: 299 }, 'delivered', null],
      [{ status: 301 }, 'scheduled', 'redirect_not_followed'],
      [{ status: 302 }, 'scheduled', 'redirect_not_followed'],
      [{ status: 307 }, 'scheduled', 'redirect_not_followed'],
      [{ status: 400 }, 'scheduled', 'http_error'],
      [{ status: 410 }, 'scheduled', 'http_error'],
      [{ status: 500 }, 'scheduled', 'http_error'],
      [{ status: 503 }, 'scheduled', 'http_error'],
      [{ status: null, error: 'timeout' }, 'scheduled', 'timeout'],
      [{ status: null, error: 'dns_failed' }, 'scheduled', 'dns_failed'],
      [{ status: null, error: 'tls_error' }, 'scheduled', 'tls_error'],
      [{ status: null, error: 'connection_failed' }, 'scheduled', 'connection_failed'],
      [{ status: null, error: 'blocked_address' }, 'scheduled', 'blocked_address'],
    ];
    for (let i = 0; i < outcomes.length; i++) await pay(accountOf(u));
    const ids = (await deliveriesOf(h.id)).map((d) => d.id);
    // Attempts run concurrently against a real database, so the answer is chosen by WHICH delivery asks (its event), not by call order.
    const eventOf = new Map(
      (
        await t.db.all<{ event_id: string }>('SELECT event_id FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at, id', h.id)
      ).map((r, k) => [r.event_id, k]),
    );
    sender.handler = (req) => outcomes[eventOf.get(req.headers['Cash.ew-Event-Id']!)!]![0] as never;
    await t.app.webhooks.tick(T0); // perEndpointConcurrency is generous in this suite: all of them go at once
    const rows = await deliveriesOf(h.id);
    expect(rows).toHaveLength(outcomes.length);
    outcomes.forEach(([, status, error], k) => {
      expect(rows[k]!.status, `#${k}`).toBe(status);
      expect(rows[k]!.error, `#${k}`).toBe(error);
    });
    expect(new Set(rows.map((r) => r.id))).toEqual(new Set(ids));
    expect(await count('SELECT COUNT(*) AS n FROM webhooks WHERE id = ? AND consecutive_failures = 0', h.id)).toBe(1); // retries pending: not failed for good yet
  });

  it('a crashing sender never leaks details and the attempt is retried', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await pay(accountOf(u));
    sender.handler = () => {
      throw new Error('boom https://secret.internal/x');
    };
    await tick(T0);
    expect((await deliveriesOf(h.id))[0]).toMatchObject({ status: 'scheduled', error: 'internal_error' });
  });

  it('refuses oversized payloads without sending', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await pay(accountOf(u));
    await t.admin.run(
      'UPDATE webhook_events SET payload = ? WHERE account_id = ?',
      'x'.repeat(WEBHOOK_LIMITS.maxPayloadBytes + 1),
      accountOf(u),
    );
    await tick(T0);
    expect(sender.calls).toHaveLength(0);
    expect((await deliveriesOf(h.id))[0]).toMatchObject({ status: 'failed', error: 'payload_too_large' });
  });

  it('stops sending to an endpoint that was disabled while work was queued', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await pay(accountOf(u));
    await pay(accountOf(u));
    await u.c.patch(`/api/developers/webhooks/${h.id}`, { enabled: false });
    expect(await tick(T0)).toBe(0);
    expect(sender.calls).toHaveLength(0);
    expect((await deliveriesOf(h.id)).map((d) => [d.status, d.error])).toEqual([
      ['failed', 'endpoint_disabled'],
      ['failed', 'endpoint_disabled'],
    ]);
  });
});

describe('claiming is atomic and fair', () => {
  it('concurrent ticks (even from several dispatchers) send each attempt exactly once', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    for (let i = 0; i < 6; i++) await pay(accountOf(u));
    sender.handler = async () => {
      await new Promise((r) => setTimeout(r, 15));
      return { status: 200 };
    };
    const w2 = new WebhookDispatcher(ctx(), { perEndpointConcurrency: 50 });
    const w3 = new WebhookDispatcher(ctx(), { perEndpointConcurrency: 50 });
    const sent = await Promise.all([tick(T0), w2.tick(T0), w3.tick(T0), tick(T0)]);
    expect(sent.reduce((a, b) => a + b, 0)).toBe(6);
    expect(sender.calls).toHaveLength(6);
    expect(new Set(sender.calls.map((c) => c.headers['Cash.ew-Event-Id'])).size).toBe(6);
    expect((await deliveriesOf(h.id)).every((d) => d.status === 'delivered' && d.attempt === 1)).toBe(true);
  });

  it('an attempt that is in flight is leased: a crash before it was recorded makes it due again later, not immediately', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await pay(accountOf(u));
    const id = (await deliveriesOf(h.id))[0]!.id;
    // simulate a worker that claimed the attempt and died
    await t.db.run('UPDATE webhook_deliveries SET attempt = 1, next_attempt_at = ? WHERE id = ?', at(60_000).toISOString(), id);
    expect(await tick(at(30_000))).toBe(0);
    expect(await tick(at(61_000))).toBe(1);
    expect((await deliveriesOf(h.id))[0]).toMatchObject({ status: 'delivered', attempt: 2 });
  });

  it('one slow endpoint with a backlog cannot starve the others (per-endpoint concurrency)', async () => {
    const slowOwner = await signedUp(t);
    const fastOwner = await signedUp(t);
    const slow = await addHook(slowOwner.c, { url: 'https://slow.example.com/h' });
    const fast = await addHook(fastOwner.c, { url: 'https://fast.example.com/h' });
    for (let i = 0; i < 5; i++) await pay(accountOf(slowOwner));
    await pay(accountOf(fastOwner));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let slowInFlight = 0;
    let slowPeak = 0;
    sender.handler = async (req) => {
      if (req.url.includes('slow')) {
        slowPeak = Math.max(slowPeak, ++slowInFlight);
        await gate;
        slowInFlight--;
      }
      return { status: 200 };
    };
    const limited = new WebhookDispatcher(ctx(), { perEndpointConcurrency: 2 });
    const run = limited.tick(T0); // not awaited yet: the slow endpoint hangs until released
    // each attempt needs several database round trips: wait (bounded) until the fast endpoint has been served while the slow one hangs
    for (let i = 0; i < 100 && !((await deliveriesOf(fast.id))[0]?.status === 'delivered' && slowPeak === 2); i++)
      await new Promise((r) => setTimeout(r, 50));
    expect(slowPeak).toBe(2); // never more than the cap in flight for the slow endpoint…
    expect((await deliveriesOf(fast.id))[0]!.status).toBe('delivered'); // …and the other endpoint was served while it hung
    release();
    expect(await run).toBe(3);
    expect((await deliveriesOf(slow.id)).filter((d) => d.status === 'delivered')).toHaveLength(2);
    // the backlog drains on later ticks
    expect(await limited.tick(at(1_000))).toBe(2);
    expect(await limited.tick(at(2_000))).toBe(1);
    expect((await deliveriesOf(slow.id)).every((d) => d.status === 'delivered')).toBe(true);
  });
});

describe('endpoint health', () => {
  it('disables an endpoint after 20 consecutive failed deliveries; a success resets the counter; re-enabling starts fresh', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    sender.handler = () => ({ status: 500 });
    const failures = async () =>
      Number((await t.db.one<{ n: number }>('SELECT consecutive_failures AS n FROM webhooks WHERE id = ?', h.id))!.n);
    const exhaust = async () => {
      let now = new Date(T0);
      for (let i = 0; i < WEBHOOK_LIMITS.maxAttempts; i++) {
        await tick(now);
        now = new Date(now.getTime() + 25 * 3_600_000);
      }
    };

    for (let i = 0; i < 5; i++) await pay(accountOf(u));
    await exhaust();
    expect(await failures()).toBe(5);
    sender.handler = () => ({ status: 200 });
    await pay(accountOf(u));
    await tick(at(100 * 86_400_000));
    expect(await failures()).toBe(0); // reset by a success

    sender.handler = () => ({ status: 500 });
    for (let i = 0; i < WEBHOOK_LIMITS.autoDisableAfter - 1; i++) await pay(accountOf(u));
    await exhaust();
    expect(await failures()).toBe(19);
    expect((await u.c.get('/api/developers/webhooks')).body.data[0]).toMatchObject({
      enabled: true,
      disabledReason: null,
      consecutiveFailures: 19,
    });

    await pay(accountOf(u));
    const queuedBefore = await count("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE webhook_id = ? AND status = 'scheduled'", h.id);
    expect(queuedBefore).toBe(1);
    await exhaust();
    const dto = (await u.c.get('/api/developers/webhooks')).body.data[0];
    expect(dto).toMatchObject({ enabled: false, disabledReason: 'consecutive_failures', consecutiveFailures: 20 });
    expect(await count("SELECT COUNT(*) AS n FROM audit_log WHERE type = 'webhook.auto_disabled' AND account_id = ?", accountOf(u))).toBe(
      1,
    );

    // nothing new is queued for a disabled endpoint
    const before = (await deliveriesOf(h.id)).length;
    await pay(accountOf(u));
    expect(await deliveriesOf(h.id)).toHaveLength(before);

    const re = await u.c.patch(`/api/developers/webhooks/${h.id}`, { enabled: true });
    expect(re.body).toMatchObject({ enabled: true, disabledReason: null, consecutiveFailures: 0 });
    await pay(accountOf(u));
    expect(await deliveriesOf(h.id)).toHaveLength(before + 1);
  });

  it('test events never count towards the failure counter and run on disabled endpoints too', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await u.c.patch(`/api/developers/webhooks/${h.id}`, { enabled: false });
    sender.handler = () => ({ status: 500 });
    const r = await u.c.post(`/api/developers/webhooks/${h.id}/test`, {});
    expect(r.status).toBe(200);
    expect(r.body.delivery).toMatchObject({
      eventType: 'webhook.test',
      status: 'failed',
      attempt: 1,
      maxAttempts: 1,
      responseStatus: 500,
      error: 'http_error',
    });
    expect(await count('SELECT consecutive_failures AS n FROM webhooks WHERE id = ?', h.id)).toBe(0);
    sender.handler = () => ({ status: 200 });
    const ok = await u.c.post(`/api/developers/webhooks/${h.id}/test`, {});
    expect(ok.body.delivery).toMatchObject({ status: 'delivered', responseStatus: 200, error: null });
    const req = sender.calls.at(-1)!;
    expect(JSON.parse(req.body)).toMatchObject({ type: 'webhook.test', data: { object: { object: 'webhook_test' } } });
    expect(verifySignature(req.headers['Cash.ew-Signature'], h.secret, req.body, Math.floor(Date.now() / 1000))).toBe('ok');
  });

  it('resend sends the same event again as a new delivery (same id, same body); disabled endpoints refuse', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await pay(accountOf(u));
    await tick(T0);
    const first = (await deliveriesOf(h.id))[0]!;
    const r = await u.c.post(`/api/developers/webhooks/${h.id}/deliveries/${first.id}/resend`, {});
    expect(r.status).toBe(200);
    expect(r.body.delivery).toMatchObject({ status: 'delivered', attempt: 1, maxAttempts: 8 });
    expect(r.body.delivery.id).not.toBe(first.id);
    expect(sender.calls).toHaveLength(2);
    expect(sender.calls[1]!.body).toBe(sender.calls[0]!.body);
    expect(sender.calls[1]!.headers['Cash.ew-Event-Id']).toBe(sender.calls[0]!.headers['Cash.ew-Event-Id']);
    expect(await count("SELECT COUNT(*) AS n FROM audit_log WHERE type = 'webhook.resent' AND account_id = ?", accountOf(u))).toBe(1);

    await u.c.patch(`/api/developers/webhooks/${h.id}`, { enabled: false });
    const blocked = await u.c.post(`/api/developers/webhooks/${h.id}/deliveries/${first.id}/resend`, {});
    expect(blocked.status).toBe(409);
    expect(sender.calls).toHaveLength(2);
  });
});

describe('secret rotation', () => {
  it('needs step-up, shows the new secret once, signs with both secrets for 24 h and then only with the new one', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await t.db.run('UPDATE sessions SET reauth_at = ?', new Date(Date.now() - 11 * 60_000).toISOString());
    const denied = await u.c.post(`/api/developers/webhooks/${h.id}/rotate-secret`, {});
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('recent_auth_required');
    expect(
      (await t.db.one<{ secret_enc_previous: string | null }>('SELECT secret_enc_previous FROM webhooks WHERE id = ?', h.id))!
        .secret_enc_previous,
    ).toBeNull();

    await reauth(u.c);
    const before = Date.now();
    const r = await u.c.post(`/api/developers/webhooks/${h.id}/rotate-secret`, {});
    expect(r.status).toBe(200);
    const next = r.body.signingSecret as string;
    expect(next).toMatch(/^cwhs_[A-Za-z0-9_-]{43}$/);
    expect(next).not.toBe(h.secret);
    expect(Date.parse(r.body.previousSecretExpiresAt) - before).toBeGreaterThan(24 * 3_600_000 - 5_000);
    expect(r.body.webhook.previousSecretExpiresAt).toBe(r.body.previousSecretExpiresAt);

    // never listed, never audited, stored encrypted
    for (const body of [
      JSON.stringify((await u.c.get('/api/developers/webhooks')).body),
      JSON.stringify(await t.db.all('SELECT meta FROM audit_log')),
    ]) {
      expect(body).not.toContain(next.slice(8, 30));
      expect(body).not.toContain(h.secret.slice(8, 30));
    }
    const enc = (await t.db.one<{ secret_enc: string; secret_enc_previous: string }>(
      'SELECT secret_enc, secret_enc_previous FROM webhooks WHERE id = ?',
      h.id,
    ))!;
    expect(enc.secret_enc + enc.secret_enc_previous).not.toMatch(/cwhs_|whsec_/);
    expect(await count("SELECT COUNT(*) AS n FROM audit_log WHERE type = 'webhook.secret_rotated' AND account_id = ?", accountOf(u))).toBe(
      1,
    );

    // inside the grace period: two v1 values, either secret verifies
    await pay(accountOf(u));
    const now = new Date();
    await tick(now);
    const req = sender.calls.at(-1)!;
    expect(parseSignatureHeader(req.headers['Cash.ew-Signature'])!.v1).toHaveLength(2);
    const s = Math.floor(now.getTime() / 1000);
    expect(verifySignature(req.headers['Cash.ew-Signature'], next, req.body, s)).toBe('ok');
    expect(verifySignature(req.headers['Cash.ew-Signature'], h.secret, req.body, s)).toBe('ok');

    // after the grace period: only the new secret
    await pay(accountOf(u));
    const later = new Date(now.getTime() + 24 * 3_600_000 + 1_000);
    await tick(later);
    const req2 = sender.calls.at(-1)!;
    const s2 = Math.floor(later.getTime() / 1000);
    expect(parseSignatureHeader(req2.headers['Cash.ew-Signature'])!.v1).toHaveLength(1);
    expect(verifySignature(req2.headers['Cash.ew-Signature'], next, req2.body, s2)).toBe('ok');
    expect(verifySignature(req2.headers['Cash.ew-Signature'], h.secret, req2.body, s2)).toBe('mismatch');
    const row = (await t.db.one<HookRow>(`SELECT ${HOOK_COLUMNS} FROM webhooks WHERE id = ?`, h.id))!;
    expect((await hookDto(t.db, row, now)).previousSecretExpiresAt).toBe(r.body.previousSecretExpiresAt);
    expect((await hookDto(t.db, row, later)).previousSecretExpiresAt).toBeNull();
  });

  it('endpoints created before the cwhs_ prefix existed (whsec_ secrets) keep signing', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    const { sealSecret } = await import('../src/modules/webhooks/secrets.js');
    const legacy = 'whsec_legacy_0123456789abcdef0123456789abcdef0123';
    await t.db.run('UPDATE webhooks SET secret_enc = ? WHERE id = ?', sealSecret(t.env, h.id, legacy), h.id);
    await pay(accountOf(u));
    await tick(T0);
    const req = sender.calls.at(-1)!;
    expect(verifySignature(req.headers['Cash.ew-Signature'], legacy, req.body, Math.floor(T0.getTime() / 1000))).toBe('ok');
  });
});

describe('retention and background work', () => {
  it('purges events (and their deliveries) older than the retention window', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await pay(accountOf(u));
    await pay(accountOf(u));
    await tick(T0);
    const old = new Date(Date.now() - (WEBHOOK_LIMITS.retentionDays + 1) * 86_400_000).toISOString();
    const victim = (await t.db.one<{ id: string }>(
      'SELECT id FROM webhook_events WHERE account_id = ? ORDER BY ctid LIMIT 1',
      accountOf(u),
    ))!.id;
    await t.admin.run('UPDATE webhook_events SET created_at = ? WHERE id = ?', old, victim);
    expect(await t.app.webhooks.purge(new Date())).toBe(1);
    expect(await deliveriesOf(h.id)).toHaveLength(1);
    expect(await count('SELECT COUNT(*) AS n FROM webhook_deliveries WHERE event_id = ?', victim)).toBe(0);
  });

  it('deleting an endpoint deletes its delivery log', async () => {
    const u = await signedUp(t);
    const h = await addHook(u.c);
    await pay(accountOf(u));
    await u.c.del(`/api/developers/webhooks/${h.id}`);
    expect(await deliveriesOf(h.id)).toHaveLength(0);
  });

  it('the background timer delivers on its own and stops when the app closes', async () => {
    const fake = new FakeSender();
    const timed = await makeApp({}, { webhooks: { sender: fake, intervalMs: 20 } });
    const u = await signedUp(timed);
    await addHook(u.c);
    await recordPayment(timed.app.ctx, { accountId: accountOf(u), mode: 'test', amount: 1_000, currency: 'EUR', outcome: 'succeeded' });
    for (let i = 0; i < 100 && fake.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    expect(fake.calls).toHaveLength(1);
    await timed.app.close();
    const n = fake.calls.length;
    await new Promise((r) => setTimeout(r, 80));
    expect(fake.calls).toHaveLength(n);
  });
});
