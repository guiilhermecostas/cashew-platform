import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiClient, ORIGIN, approvedUser, createApiKey, makeApp, type TestCtx } from './helpers.js';

/**
 * WHITE-LABEL GUARD. Merchants integrate with Cash.ew only: nothing returned by the merchant-facing API (/v1) — bodies,
 * error messages, headers, ids — may name the card processor behind it or carry processor-shaped tokens. The processor is an
 * internal implementation detail that can change without merchants noticing.
 * (Cash.ew's own `sk_test_` / `sk_live_` key prefixes are deliberately allowed.)
 */
const FORBIDDEN =
  /stripe|payment[_ ]?intent|\bpi_[A-Za-z0-9]|_secret_|\bpk_(test|live)_|\bre_[A-Za-z0-9]{6,}|\bch_[A-Za-z0-9]{6,}|publishable|clientSecret|client_secret|"gateway"|processor"?\s*:\s*"stripe/i;

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

describe('merchant API is processor-agnostic', () => {
  it('no response, error, header or id reveals the processor', async () => {
    const u = await approvedUser(t);
    const api = new ApiClient(t.app, await createApiKey(u.c, 'test'));
    const bad = new ApiClient(t.app, null);
    const seen: { label: string; text: string }[] = [];
    const rec = (label: string, r: { raw: string; headers: Record<string, unknown> }) =>
      seen.push({ label, text: `${r.raw}\n${JSON.stringify(r.headers)}` });

    const created = await api.post(
      '/v1/payment-sessions',
      { amount: 2_500, currency: 'usd', description: 'Order', metadata: { order: '1' } },
      { 'idempotency-key': 'wl-1' },
    );
    rec('create', created);
    rec(
      'idempotent replay',
      await api.post(
        '/v1/payment-sessions',
        { amount: 2_500, currency: 'usd', description: 'Order', metadata: { order: '1' } },
        { 'idempotency-key': 'wl-1' },
      ),
    );
    rec('create eur', await api.post('/v1/payment-sessions', { amount: 1_800, currency: 'EUR' }));
    const id = created.body.id as string;
    rec('retrieve', await api.get(`/v1/payment-sessions/${id}`));
    rec('list', await api.get('/v1/payment-sessions?limit=5'));
    rec('balance', await api.get('/v1/balance'));

    // pay it through the (sandbox) hosted checkout, then refund
    expect(
      (await new ApiClient(t.app, null).post(`/api/checkout/${id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN })).status,
    ).toBe(200);
    rec('retrieve paid', await api.get(`/v1/payment-sessions/${id}`));
    // every other status of the session vocabulary: failed, expired
    const declined = (await api.post('/v1/payment-sessions', { amount: 1_100, currency: 'usd' })).body.id as string;
    await new ApiClient(t.app, null).post(`/api/checkout/${declined}/sandbox-confirm`, { scenario: 'declined' }, { origin: ORIGIN });
    rec('retrieve failed', await api.get(`/v1/payment-sessions/${declined}`));
    const lapsed = (await api.post('/v1/payment-sessions', { amount: 1_200, currency: 'usd' })).body.id as string;
    await t.db.run('UPDATE checkout_sessions SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), lapsed);
    rec('retrieve expired', await api.get(`/v1/payment-sessions/${lapsed}`));
    for (const status of ['open', 'succeeded', 'failed', 'refunded', 'expired'])
      rec(`list ${status}`, await api.get(`/v1/payment-sessions?status=${status}`));
    const refund = await api.post(`/v1/payment-sessions/${id}/refunds`, { amount: 1_000 });
    rec('refund', refund);
    expect(refund.status).toBe(201);
    expect(refund.body.id).toMatch(/^ref_/);
    rec('over-refund error', await api.post(`/v1/payment-sessions/${id}/refunds`, { amount: 999_999 }));

    // every kind of error envelope
    rec('401 bad key', await bad.get('/v1/balance'));
    rec('400 currency', await api.post('/v1/payment-sessions', { amount: 2_500, currency: 'gbp' }));
    rec('400 amount', await api.post('/v1/payment-sessions', { amount: 5, currency: 'usd' }));
    rec('400 unknown field', await api.post('/v1/payment-sessions', { amount: 2_500, currency: 'usd', gateway: 'x' }));
    rec('404', await api.get('/v1/payment-sessions/pay_doesnotexistdoesnotexi'));
    rec('409 idempotency', await api.post('/v1/payment-sessions', { amount: 9_999, currency: 'usd' }, { 'idempotency-key': 'wl-1' }));
    rec('404 route', await api.get('/v1/nope'));

    expect(seen.length).toBeGreaterThan(15);
    for (const { label, text } of seen) expect(text, `"${label}" leaks the processor`).not.toMatch(FORBIDDEN);
    // the status vocabulary of a session never contains "pending": open | succeeded | failed | refunded | expired
    const statuses = ['retrieve', 'retrieve paid', 'retrieve failed', 'retrieve expired'].map(
      (l) => JSON.parse(seen.find((x) => x.label === l)!.text.split('\n')[0]!).status as string,
    );
    expect(statuses).toEqual(['open', 'succeeded', 'failed', 'expired']);
    expect((await api.get('/v1/payment-sessions?status=pending')).status).toBe(400);
    // the session object has exactly the merchant-facing shape
    expect(Object.keys(created.body).sort()).toEqual(
      [
        'amount',
        'checkoutUrl',
        'createdAt',
        'currency',
        'customerEmail',
        'description',
        'expiresAt',
        'id',
        'metadata',
        'mode',
        'object',
        'status',
      ].sort(),
    );
  });

  it('live mode without a configured processor answers with a neutral error', async () => {
    const u = await approvedUser(t);
    const live = new ApiClient(t.app, await createApiKey(u.c, 'live'));
    const r = await live.post('/v1/payment-sessions', { amount: 2_500, currency: 'usd' });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('payments_unavailable');
    expect(r.raw).not.toMatch(FORBIDDEN);
  });

  it('the dashboard payment-session endpoint is processor-agnostic too', async () => {
    const u = await approvedUser(t);
    const r = await u.c.post('/api/payment-sessions', { mode: 'test', amount: 2_000, currency: 'eur' });
    expect(r.status).toBe(201);
    expect(JSON.stringify(r.body)).not.toMatch(FORBIDDEN);
  });
});

describe('KPI dashboard endpoint is processor-agnostic and PII-free', () => {
  it('no KPI response mentions the processor, carries provider-shaped tokens, raw failure codes or customer e-mails', async () => {
    const u = await approvedUser(t);
    const id = u.session.account.id;
    const now = Date.now();
    // Failure codes in the database may be whatever a processor reported: they must never be echoed back.
    const codes = ['card_declined', 'insufficient_funds', 'pi_3Rawprocessor1234_secret_abcdef', 'stripe_error_xyz', null];
    codes.forEach((code, i) =>
      t.db.run(
        "INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, card_brand, customer_email, failure_code, created_at) VALUES (?,?,'test',?,'USD',0,0,'failed','card','visa',?,?,?)",
        `pay_wlkpi_f${i}`,
        id,
        1_000 + i,
        `buyer${i}@example.com`,
        code,
        new Date(now - (i + 1) * 3_600_000).toISOString(),
      ),
    );
    for (const mode of ['test', 'live'] as const)
      for (const currency of ['USD', 'EUR'] as const)
        await t.db.run(
          "INSERT INTO payments (id, account_id, mode, amount, currency, fee, net, status, method, card_brand, customer_email, created_at) VALUES (?,?,?,?,?,59,1941,'refunded','card','mastercard','repeat@example.com',?)",
          `pay_wlkpi_${mode}_${currency}`,
          id,
          mode,
          2_000,
          currency,
          new Date(now - 7_200_000).toISOString(),
        );
    expect((await u.c.post('/api/payouts', { mode: 'test', currency: 'USD', amount: 100 })).status).toBeLessThan(500);

    const seen: string[] = [];
    for (const qs of [
      '',
      '?days=7&currency=EUR',
      '?days=90&tz=America/Sao_Paulo',
      '?days=365&tz=Europe/Berlin&mode=live',
      '?days=30&currency=EUR&mode=live&tz=Pacific/Kiritimati',
      '?days=999', // error envelope
      '?tz=stripe/payment_intent',
    ]) {
      const r = await u.c.get(`/api/kpi${qs}`);
      seen.push(`${r.status} ${JSON.stringify(r.body)} ${JSON.stringify(r.headers)}`);
    }
    expect(seen).toHaveLength(7);
    for (const text of seen) {
      expect(text).not.toMatch(FORBIDDEN);
      expect(text).not.toMatch(/card_declined|stripe_error|buyer\d@|repeat@|example\.com/);
    }
  });
});
