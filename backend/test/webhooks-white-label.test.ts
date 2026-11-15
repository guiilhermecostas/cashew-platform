import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiClient, ORIGIN, approvedUser, createApiKey, makeApp, reauth, type TestCtx } from './helpers.js';
import { FakeSender } from './fake-webhook-sender.js';

/**
 * WHITE-LABEL GUARD for outbound webhooks: the request body, every header, the signing secret format, event ids and every dashboard
 * response about endpoints and deliveries must be Cash.ew-only. No processor name, no processor-shaped ids or tokens (including the
 * `whsec_` signing-secret prefix) may appear anywhere a merchant can see.
 */
const FORBIDDEN =
  /stripe|payment[_ ]?intent|\bpi_[A-Za-z0-9]|_secret_|\bpk_(test|live)_|\bre_[A-Za-z0-9]{6,}|\bch_[A-Za-z0-9]{6,}|publishable|clientSecret|client_secret|gateway|processor|whsec_/i;

const sender = new FakeSender();
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp({}, { webhooks: { sender, dispatcher: { perEndpointConcurrency: 50 } } });
});
afterAll(async () => {
  await t.app.close();
});

describe('webhooks are processor-agnostic', () => {
  it('requests, headers, secrets, ids and dashboard responses never reveal the processor', async () => {
    const u = await approvedUser(t);
    const W = '/api/developers/webhooks';
    const seen: { label: string; text: string }[] = [];
    const rec = (label: string, text: unknown) => seen.push({ label, text: typeof text === 'string' ? text : JSON.stringify(text) });

    const created = await u.c.post(W, {
      url: 'https://hooks.example.com/cashew',
      events: ['payment.succeeded', 'payment.failed', 'payment.refunded', 'payout.paid', 'payout.failed'],
    });
    rec('create', created.body);
    expect(created.body.signingSecret).toMatch(/^cwhs_/);
    const id = created.body.webhook.id as string;

    // drive every event type: card payment through the public API + hosted checkout, decline, refund, simulated payments, payout
    const api = new ApiClient(t.app, await createApiKey(u.c, 'test'));
    const ok = (await api.post('/v1/payment-sessions', { amount: 2_500, currency: 'usd', metadata: { order: '1001' } })).body.id as string;
    const bad = (await api.post('/v1/payment-sessions', { amount: 1_100, currency: 'eur' })).body.id as string;
    const anon = new ApiClient(t.app, null);
    await anon.post(`/api/checkout/${ok}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN });
    await anon.post(`/api/checkout/${bad}/sandbox-confirm`, { scenario: 'declined_funds' }, { origin: ORIGIN });
    await api.post(`/v1/payment-sessions/${ok}/refunds`, { amount: 500 });
    await u.c.post('/api/payments/test', { amount: 4_000, currency: 'USD', outcome: 'succeeded' });
    await t.admin.run(
      "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,'test','USD',50000,'adjustment','x',?,?)",
      u.session.account.id,
      new Date(0).toISOString(),
      new Date().toISOString(),
    );
    await u.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 10_000 });
    await t.admin.run(
      'UPDATE payouts SET created_at = ?, arrival_date = ?',
      new Date(Date.now() - 3_600_000).toISOString(),
      new Date(Date.now() - 1_000).toISOString(),
    );
    await u.c.get('/api/payouts?mode=test'); // lazily persists the payout status → announces payout.paid

    sender.reset();
    await t.app.webhooks.tick(new Date(Date.now() + 1_000));
    await u.c.post(`${W}/${id}/test`, {});
    expect(sender.calls.length).toBeGreaterThanOrEqual(6);
    const types = new Set(sender.calls.map((c) => c.headers['Cash.ew-Event-Type']));
    expect([...types].sort()).toEqual(['payment.failed', 'payment.refunded', 'payment.succeeded', 'payout.paid', 'webhook.test']);
    for (const c of sender.calls) {
      rec(`body ${c.headers['Cash.ew-Event-Type']}`, c.body);
      rec(`headers ${c.headers['Cash.ew-Event-Type']}`, c.headers);
      expect(Object.keys(c.headers).sort()).toEqual(
        ['Cash.ew-Delivery-Attempt', 'Cash.ew-Event-Id', 'Cash.ew-Event-Type', 'Cash.ew-Signature', 'Content-Type', 'User-Agent'].sort(),
      );
      expect(JSON.parse(c.body).id).toMatch(/^evt_/);
    }

    rec('list', (await u.c.get(W)).body);
    const deliveries = await u.c.get(`${W}/${id}/deliveries?limit=50`);
    rec('deliveries', deliveries.body);
    for (const d of deliveries.body.data.slice(0, 3)) rec('event', (await u.c.get(`${W}/${id}/events/${d.eventId}`)).body);
    await reauth(u.c);
    const rotated = await u.c.post(`${W}/${id}/rotate-secret`, {});
    expect(rotated.body.signingSecret).toMatch(/^cwhs_/);
    rec('rotate', rotated.body);
    rec('test', (await u.c.post(`${W}/${id}/test`, {})).body);
    rec('404', (await u.c.get(`${W}/whk_nope/deliveries`)).body);
    rec('400', (await u.c.post(W, { url: 'https://localhost/x', events: ['payment.succeeded'] })).body);

    for (const { label, text } of seen) expect(text, `"${label}" leaks the processor`).not.toMatch(FORBIDDEN);
    // payments never use the word "pending"; payouts legitimately do
    for (const c of sender.calls.filter((x) => x.headers['Cash.ew-Event-Type']!.startsWith('payment.')))
      expect(c.body).not.toMatch(/pending/i);
  });
});
