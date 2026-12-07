import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mode } from '@cashew/shared';
import { sweepPix } from '../src/modules/checkout/pix.js';
import { pixWebhookToken, verifyPixToken } from '../src/modules/checkout/pix-token.js';
import { PixPartnerGateway } from '../src/modules/gateway/pix/partner.js';
import { AppError } from '../src/lib/errors.js';
import { ApiClient, approvedUser, createApiKey, makeApp, tamper, type TestCtx } from './helpers.js';
import { startFakePixPartner, type FakePixPartner } from './fake-pix-partner.js';

/**
 * LIVE Pix against a fake of the payment partner: the postback address we hand over, what a call to it may and may not do, and every state the partner
 * can report. The webhook is only a TRIGGER: the money follows the partner's answer to our own lookup, never the body of the call.
 */
let t: TestCtx;
let fake: FakePixPartner;
let gateway: PixPartnerGateway;
const logged: string[] = [];
const spies: Array<{ mockRestore(): void }> = [];

beforeAll(async () => {
  fake = await startFakePixPartner();
  t = await makeApp();
  gateway = new PixPartnerGateway(fake.accepts, { baseUrl: fake.url });
  // Live mode uses the partner whose address is the fake; everything else (test mode, the simulator) is the registry's own.
  const gws = t.app.ctx.gateways;
  const pix = gws.pix.bind(gws);
  const byName = gws.pixByName.bind(gws);
  spies.push(vi.spyOn(gws, 'pix').mockImplementation((mode: Mode) => (mode === 'live' ? gateway : pix(mode))));
  spies.push(vi.spyOn(gws, 'pixByName').mockImplementation((name, mode) => (name === 'pix' ? gateway : byName(name, mode))));
  for (const level of ['info', 'warn', 'error'] as const)
    spies.push(vi.spyOn(t.app.ctx.log, level).mockImplementation(((...a: unknown[]) => void logged.push(JSON.stringify(a))) as never));
});
afterAll(async () => {
  // Whatever happened in this file, the partner's name and the credentials never reached a log line.
  const all = logged.join('\n');
  expect(all.toLowerCase()).not.toContain('mangofy');
  expect(all).not.toContain(fake.accepts.authorization);
  expect(all).not.toContain(fake.accepts.storeCode);
  for (const s of spies) s.mockRestore();
  await t.app.close();
  await fake.close();
});
beforeEach(() => {
  fake.mode = {};
  fake.calls.length = 0;
});

const ctx = () => t.app.ctx;
async function liveMerchant() {
  const u = await approvedUser(t);
  const secret = await createApiKey(u.c, 'live');
  await u.c.post('/api/developers/webhooks', {
    url: 'https://hooks.example.com/cashew',
    events: ['payment.succeeded', 'payment.refunded'],
    mode: 'live',
  });
  return { ...u, api: new ApiClient(t.app, secret), accountId: u.session.account.id as string };
}
let cpfN = 0;
const cpfs = ['52998224725', '11144477735', '39053344705', '16899535009', '12345678909', '93541134780', '12312312387', '98765432100'];
/** A valid CPF per call (the live partner has no scenarios: any document is a document). */
const nextCpf = () => cpfs[cpfN++ % cpfs.length]!;
const start = async (m: Awaited<ReturnType<typeof liveMerchant>>, over: Record<string, unknown> = {}) => {
  const r = await m.api.post('/v1/payment-sessions', {
    amount: 10_000,
    currency: 'brl',
    paymentMethod: 'pix',
    customerEmail: 'rita@example.com.br',
    customer: { name: 'Rita Almeida', taxId: nextCpf() },
    ...over,
  });
  expect(r.status, r.raw ?? '').toBe(201);
  const call = fake.calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/payment').at(-1)!;
  const postback = new URL((call.body as { postback_url: string }).postback_url);
  const code = [...fake.payments.keys()].at(-1)!;
  // The fake always says "valid until June 2026", which is already past: keep OUR copy of the expiry in the future, so only the partner's words decide.
  await tamper(t, 'UPDATE pix_charges SET expires_at = ? WHERE session_id = ?', new Date(Date.now() + 86_400_000).toISOString(), r.body.id);
  return { session: r.body, postback: postback.pathname, code, call };
};
const webhook = (path: string, body: unknown = { payment_status: 'approved' }) =>
  t.app.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });
const chargeOf = (id: string) =>
  t.db.one<{ id: string; status: string; flag: string | null; failure_code: string | null; provider: string; copy_paste: string | null }>(
    'SELECT id, status, flag, failure_code, provider, copy_paste FROM pix_charges WHERE session_id = ?',
    id,
  );
const paymentOf = (id: string) => t.db.one<{ status: string; fee: string }>('SELECT status, fee FROM payments WHERE id = ?', id);
const count = async (sql: string, ...p: (string | number)[]) => Number((await t.db.one<{ n: string }>(sql, ...p))!.n);
const ledger = (id: string, type: string) => count('SELECT COUNT(*) AS n FROM ledger_entries WHERE ref_id = ? AND type = ?', id, type);

describe('the postback address and the request to the partner', () => {
  it('a live charge below the partner’s minimum (R$5,00) is refused with a clear message BEFORE the partner is called; the minimum itself goes through', async () => {
    const m = await liveMerchant();
    const low = await m.api.post('/v1/payment-sessions', {
      amount: 499,
      currency: 'brl',
      paymentMethod: 'pix',
      customerEmail: 'rita@example.com.br',
      customer: { name: 'Rita Almeida', taxId: nextCpf() },
    });
    expect(low.status).toBe(400);
    expect(low.body.error.message).toContain('minimum');
    expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    const { session } = await start(m, { amount: 500 });
    expect(session.amount).toBe(500);
  });

  it('a partner that insists on a phone: an API call without one still works, with the store owner’s mobile number and nothing of the payer’s', async () => {
    const m = await liveMerchant();
    await ctx().db.run(`UPDATE users SET phone = ? WHERE account_id = ? AND team_role = 'owner'`, '+55 (11) 98765-4321', m.accountId);
    fake.mode.create = '422-needs-both';
    const { session, call } = await start(m);
    expect(session.amount).toBe(10_000);
    const sent = (call.body as { customer: Record<string, unknown> }).customer;
    expect(sent.phone).toBe('5511987654321');
    expect(typeof sent.ip).toBe('string'); // the address the API call came from stands in
    expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(2);
    // and a store whose number is not a Brazilian mobile is refused with the field named, as before
    await ctx().db.run(`UPDATE users SET phone = ? WHERE account_id = ? AND team_role = 'owner'`, '+351 912 345 678', m.accountId);
    const r = await m.api.post('/v1/payment-sessions', {
      amount: 10_000,
      currency: 'brl',
      paymentMethod: 'pix',
      customerEmail: 'rita@example.com.br',
      customer: { name: 'Rita Almeida', taxId: nextCpf() },
    });
    expect(r.status).toBe(400);
    expect(r.body.error.fields).toMatchObject({ 'customer.phone': expect.any(String) });
  });

  it('sends the amount in centavos, our session id as the reference, no payer data we do not have, and an address with a token only we can make', async () => {
    const m = await liveMerchant();
    const { session, postback, call } = await start(m, {
      description: 'Curso',
      customer: { name: 'Rita Almeida', taxId: '52998224725', phone: '(11) 91234-5678' },
    });
    expect(call.headers['authorization']).toBe(fake.accepts.authorization);
    expect(call.headers['store-code']).toBe(fake.accepts.storeCode);
    expect(call.body).toMatchObject({
      external_code: session.id,
      payment_method: 'pix',
      payment_amount: 10_000,
      installments: 1,
      customer: { name: 'Rita Almeida', document: '52998224725', email: 'rita@example.com.br', phone: '5511912345678' },
      pix: { expires_in_days: 1 },
    });
    expect((call.body as { customer: Record<string, unknown> }).customer).not.toHaveProperty('ip'); // an API call comes from the merchant's server, not the payer
    const token = postback.replace('/webhooks/pix/', '');
    const chargeId = (await chargeOf(session.id))!.id;
    expect(token).toMatch(/^pxc_[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);
    expect(verifyPixToken(ctx(), token)).toBe(chargeId);
    expect(token).toBe(pixWebhookToken(ctx(), chargeId));
    expect((await chargeOf(session.id))!).toMatchObject({ provider: 'pix', status: 'pending' });
  });

  it('a token is bound to its charge and to this server; anything else verifies as nothing', async () => {
    const id = 'pxc_AAAAAAAAAAAAAAAAAAAAAA';
    const good = pixWebhookToken(ctx(), id);
    expect(verifyPixToken(ctx(), good)).toBe(id);
    const [, mac] = good.split('.') as [string, string];
    for (const bad of [
      `pxc_BBBBBBBBBBBBBBBBBBBBBB.${mac}`, // another charge, this charge's mac
      `${id}.${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`, // one character off
      `${id}.${mac}.x`,
      `${id}.`,
      `.${mac}`,
      id,
      '',
      'x'.repeat(500),
      `${id}.${'A'.repeat(43)}`,
      undefined,
      42,
      null,
    ])
      expect(verifyPixToken(ctx(), bad as never), String(bad)).toBeNull();
  });
});

describe('the webhook is only a trigger', () => {
  it('a call while the partner says "pending" changes nothing, whatever its body claims', async () => {
    const m = await liveMerchant();
    const { session, postback } = await start(m);
    const r = await webhook(postback, { payment_status: 'approved', payment_amount: 10_000 });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ received: true });
    expect(await chargeOf(session.id)).toMatchObject({ status: 'pending' });
    expect(await paymentOf(session.id)).toBeFalsy();
  });

  it('a call while the partner says "approved" books the payment once, even when its own body says "refused"; a replay and the sweeper add nothing', async () => {
    const m = await liveMerchant();
    const { session, postback, code } = await start(m);
    fake.payments.get(code)!.status = 'approved';
    expect((await webhook(postback, { payment_status: 'refused' })).statusCode).toBe(200);
    expect(await paymentOf(session.id)).toMatchObject({ status: 'succeeded' });
    expect(await chargeOf(session.id)).toMatchObject({ status: 'paid', copy_paste: null });
    expect((await webhook(postback)).statusCode).toBe(200);
    expect((await webhook(postback)).statusCode).toBe(200);
    fake.calls.length = 0;
    await sweepPix(ctx(), new Date(Date.now() + 3_600_000)); // a paid charge is not asked about by the sweeper: only its webhook says something new
    expect(fake.calls.filter((c) => c.path.endsWith(`/${code}`))).toHaveLength(0);
    expect(await ledger(session.id, 'payment')).toBe(1);
    expect(await ledger(session.id, 'fee')).toBe(1);
    expect(await count('SELECT COUNT(*) AS n FROM webhook_events WHERE account_id = ?', m.accountId)).toBe(1);
    // the phone alert (ADR-0045): ONE announcement for this paid live sale, with its amount and currency, queued with the booking
    expect(
      await count('SELECT COUNT(*) AS n FROM push_outbox WHERE payment_id = ? AND amount = 10000 AND currency = ?', session.id, 'BRL'),
    ).toBe(1);
  });

  it('a call with a wrong, foreign or malformed token is "Invalid webhook request." and changes nothing, even when the partner says approved', async () => {
    const m = await liveMerchant();
    const { session, postback, code } = await start(m);
    fake.payments.get(code)!.status = 'approved';
    const token = postback.replace('/webhooks/pix/', '');
    const [id, mac] = token.split('.') as [string, string];
    const foreignMac = pixWebhookToken(ctx(), 'pxc_ZZZZZZZZZZZZZZZZZZZZZZ').split('.')[1]!;
    for (const bad of [`${id}.${'A'.repeat(43)}`, `${id}.${foreignMac}`, `${id}`, `${id}.${mac}x`, 'nope', `${id}.${mac.toUpperCase()}`]) {
      const r = await webhook(`/webhooks/pix/${bad}`);
      expect(r.statusCode, bad).toBe(400);
      expect(r.json().error.message).toBe('Invalid webhook request.');
      expect(r.body.toLowerCase()).not.toContain('token');
    }
    expect(await paymentOf(session.id)).toBeFalsy();
    expect(await chargeOf(session.id)).toMatchObject({ status: 'pending' });
    expect((await webhook(postback)).statusCode).toBe(200); // the real address still works
    expect(await paymentOf(session.id)).toMatchObject({ status: 'succeeded' });
  });

  it('a valid token for a charge we do not have is a quiet 200 (nothing to say, nothing booked)', async () => {
    const r = await webhook(`/webhooks/pix/${pixWebhookToken(ctx(), 'pxc_YYYYYYYYYYYYYYYYYYYYYY')}`);
    expect(r.statusCode).toBe(200);
  });

  it('a partner that cannot answer: still a 2xx to the call, nothing changes, and the sweeper asks again later', async () => {
    const m = await liveMerchant();
    const { session, postback, code } = await start(m);
    fake.payments.get(code)!.status = 'approved';
    fake.mode.lookup = '500';
    expect((await webhook(postback)).statusCode).toBe(200);
    expect(await paymentOf(session.id)).toBeFalsy();
    fake.mode.lookup = undefined;
    await sweepPix(ctx(), new Date(Date.now() + 120_000));
    expect(await paymentOf(session.id)).toMatchObject({ status: 'succeeded' });
  });

  it('the partner wraps its answer in `data` (as it really does): an approved sale is booked all the same, once', async () => {
    const m = await liveMerchant();
    const { session, postback, code } = await start(m);
    fake.mode.lookup = 'wrapped';
    fake.payments.get(code)!.status = 'approved';
    expect((await webhook(postback)).statusCode).toBe(200);
    expect(await chargeOf(session.id)).toMatchObject({ status: 'paid' });
    expect(await paymentOf(session.id)).toMatchObject({ status: 'succeeded' });
    expect((await webhook(postback)).statusCode).toBe(200); // the partner repeats itself
    expect(await ledger(session.id, 'payment')).toBe(1);
    // and the sweeper (no webhook at all) finds a sale it was never told about
    const other = await start(m);
    fake.payments.get(other.code)!.status = 'approved';
    await tamper(
      t,
      'UPDATE pix_charges SET next_check_at = ? WHERE session_id = ?',
      new Date(Date.now() - 1000).toISOString(),
      other.session.id,
    );
    await sweepPix(ctx());
    expect(await paymentOf(other.session.id)).toMatchObject({ status: 'succeeded' });
  });

  it('an amount that is not ours is NOT booked as a success: flagged for staff, no payment, no money', async () => {
    const m = await liveMerchant();
    const { session, postback, code } = await start(m);
    const p = fake.payments.get(code)!;
    p.status = 'approved';
    p.amount = 9_999;
    expect((await webhook(postback)).statusCode).toBe(200);
    expect(await paymentOf(session.id)).toBeFalsy();
    expect(await chargeOf(session.id)).toMatchObject({ status: 'expired', flag: 'amount_mismatch' });
    expect(await ledger(session.id, 'payment')).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM audit_log WHERE account_id = ? AND type = 'payment.mismatch'", m.accountId)).toBe(1);
  });

  it('a word the partner has never used before changes nothing', async () => {
    const m = await liveMerchant();
    const { session, postback, code } = await start(m);
    for (const word of ['something-new', 'gateway_error', 'system_error', '']) {
      fake.payments.get(code)!.status = word;
      expect((await webhook(postback)).statusCode).toBe(200);
      expect(await chargeOf(session.id), word).toMatchObject({ status: 'pending' });
    }
    expect(await paymentOf(session.id)).toBeFalsy();
  });

  it.each([
    ['expired', 'pix_expired'],
    ['canceled', 'pix_canceled'],
    ['canceled_antifraud', 'pix_canceled'],
    ['refused', 'pix_canceled'],
  ])('"%s" ends the charge without a payment (%s), and the link stays open for a new code', async (word, failure) => {
    const m = await liveMerchant();
    const { session, postback, code } = await start(m);
    fake.payments.get(code)!.status = word;
    expect((await webhook(postback)).statusCode).toBe(200);
    expect(await chargeOf(session.id)).toMatchObject({ status: 'expired', failure_code: failure, copy_paste: null });
    expect(await paymentOf(session.id)).toBeFalsy();
    expect((await m.api.get(`/v1/payment-sessions/${session.id}`)).body).toMatchObject({
      status: 'open',
      pix: { status: 'expired', failureCode: failure },
    });
  });
});

describe('after the payment', () => {
  const paid = async () => {
    const m = await liveMerchant();
    const s = await start(m);
    fake.payments.get(s.code)!.status = 'approved';
    await webhook(s.postback);
    return { m, ...s };
  };

  it('a refund asked through the API is confirmed by the partner later: the money leaves the balance only then, once', async () => {
    const { m, session, postback, code } = await paid();
    const asked = await m.api.post(`/v1/payment-sessions/${session.id}/refunds`, {});
    expect(asked.status).toBe(201);
    expect(asked.body.status).toBe('pending');
    expect(fake.calls.some((c) => c.path === `/api/v1/payment/refund/${code}`)).toBe(true);
    expect(fake.payments.get(code)!.status).toBe('refunded_requested');
    expect(await ledger(session.id, 'refund')).toBe(0);
    await webhook(postback); // the partner has not finished: nothing moves
    expect(await chargeOf(session.id)).toMatchObject({ status: 'refund_requested' });
    expect(await ledger(session.id, 'refund')).toBe(0);
    fake.payments.get(code)!.status = 'refunded';
    await webhook(postback);
    await webhook(postback);
    expect(await chargeOf(session.id)).toMatchObject({ status: 'refunded' });
    expect(await paymentOf(session.id)).toMatchObject({ status: 'refunded' });
    expect(await ledger(session.id, 'refund')).toBe(1);
    const ev = await t.db.all<{ type: string; payload: string }>(
      'SELECT type, payload FROM webhook_events WHERE account_id = ? ORDER BY created_at, id',
      m.accountId,
    );
    expect(ev.map((e) => e.type)).toEqual(['payment.succeeded', 'payment.refunded']);
    expect(JSON.parse(ev[1]!.payload).data.object.id).toBe(asked.body.id);
  });

  it('a refund the partner could not do puts the charge back to "paid" and flags it; the merchant keeps the money', async () => {
    const { m, session, postback, code } = await paid();
    await m.api.post(`/v1/payment-sessions/${session.id}/refunds`, {});
    fake.payments.get(code)!.status = 'refunded_error';
    await webhook(postback);
    expect(await chargeOf(session.id)).toMatchObject({ status: 'paid', flag: 'refund_failed' });
    expect(await paymentOf(session.id)).toMatchObject({ status: 'succeeded' });
    expect(await ledger(session.id, 'refund')).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM audit_log WHERE account_id = ? AND type = 'pix.refund_failed'", m.accountId)).toBe(1);
  });

  it('a refund the partner refuses ("not allowed") is a 409 and the charge stays paid', async () => {
    const { m, session } = await paid();
    fake.mode.refund = '409';
    const r = await m.api.post(`/v1/payment-sessions/${session.id}/refunds`, {});
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('payment_not_refundable');
    expect(await chargeOf(session.id)).toMatchObject({ status: 'paid' });
    fake.mode.refund = '500';
    expect((await m.api.post(`/v1/payment-sessions/${session.id}/refunds`, {})).status).toBe(502);
    expect(await chargeOf(session.id)).toMatchObject({ status: 'paid' });
  });

  it('a MED (the partner says "in dispute") opens one provider chargeback and marks the charge MED', async () => {
    const { m, session, postback, code } = await paid();
    for (const word of ['in_dispute', 'charge_back_requested', 'charge_back']) {
      fake.payments.get(code)!.status = word;
      await webhook(postback);
    }
    expect(await chargeOf(session.id)).toMatchObject({ status: 'med' });
    expect(
      await count("SELECT COUNT(*) AS n FROM chargebacks WHERE payment_id = ? AND provider = 'pix' AND source = 'provider'", session.id),
    ).toBe(1);
    expect(await paymentOf(session.id)).toMatchObject({ status: 'succeeded' });
    expect((await m.api.get(`/v1/payment-sessions/${session.id}`)).body.pix.status).toBe('med');
  });

  it('safety net: a MED whose postback never came is found by the sweeper, but only when the charge was last looked at 12 hours ago, and never after 90 days', async () => {
    const { m, session, code } = await paid();
    fake.payments.get(code)!.status = 'in_dispute'; // the partner says MED, nobody called our postback
    const hours = (h: number) => new Date(Date.now() + h * 3_600_000);
    fake.calls.length = 0;
    await sweepPix(ctx(), hours(1)); // looked at a moment ago: left alone
    expect(fake.calls.filter((c) => c.method === 'GET' && c.path.endsWith(`/${code}`))).toHaveLength(0); // (other tests' waiting charges are due, and are asked)
    expect(await chargeOf(session.id)).toMatchObject({ status: 'paid' });
    await sweepPix(ctx(), hours(13)); // 12 hours have passed: asked, and found
    expect(await chargeOf(session.id)).toMatchObject({ status: 'med' });
    expect(
      await count("SELECT COUNT(*) AS n FROM chargebacks WHERE payment_id = ? AND provider = 'pix' AND source = 'provider'", session.id),
    ).toBe(1);
    expect((await m.api.get(`/v1/payment-sessions/${session.id}`)).body.pix.status).toBe('med');
  });

  it('safety net: a paid charge that keeps being paid is asked about once per 12 hours, and a partner that cannot answer is not hammered', async () => {
    const { session, code } = await paid();
    const hours = (h: number) => new Date(Date.now() + h * 3_600_000);
    const looks = () => fake.calls.filter((c) => c.method === 'GET' && c.path.endsWith(`/${code}`)).length;
    fake.calls.length = 0;
    await sweepPix(ctx(), hours(13));
    await sweepPix(ctx(), hours(13.1)); // just looked: not again
    expect(looks()).toBe(1);
    fake.mode.lookup = '500'; // the partner is down: one attempt per window, the next sweeps stay quiet
    await sweepPix(ctx(), hours(26));
    await sweepPix(ctx(), hours(26.1));
    expect(looks()).toBe(2);
    expect(await chargeOf(session.id)).toMatchObject({ status: 'paid' });
    // past the 90-day window nothing is asked any more
    await tamper(
      t,
      'UPDATE pix_charges SET paid_at = ?, updated_at = ? WHERE session_id = ?',
      '2020-01-01T00:00:00.000Z',
      '2020-01-01T00:00:00.000Z',
      session.id,
    );
    fake.mode.lookup = undefined;
    fake.calls.length = 0;
    await sweepPix(ctx(), hours(40));
    expect(looks()).toBe(0);
  });

  it('a partial refund done by the partner is flagged for staff and books nothing', async () => {
    const { session, postback, code } = await paid();
    fake.payments.get(code)!.status = 'partial_refunded';
    await webhook(postback);
    expect(await chargeOf(session.id)).toMatchObject({ status: 'paid', flag: 'provider_reversal' });
    expect(await paymentOf(session.id)).toMatchObject({ status: 'succeeded' });
    expect(await ledger(session.id, 'refund')).toBe(0);
  });

  it('a refund done by the partner on its own (we never asked) is booked in full when its webhook arrives', async () => {
    const { session, postback, code } = await paid();
    fake.payments.get(code)!.status = 'refunded';
    await webhook(postback);
    expect(await chargeOf(session.id)).toMatchObject({ status: 'refunded' });
    expect(await paymentOf(session.id)).toMatchObject({ status: 'refunded' });
    expect(await ledger(session.id, 'refund')).toBe(1);
  });

  it('a webhook we were late for: the partner says "refunded" while we still hold the charge as pending: the payment is booked first, then the refund', async () => {
    const m = await liveMerchant();
    const { session, postback, code } = await start(m);
    fake.payments.get(code)!.status = 'refunded';
    await webhook(postback);
    expect(await chargeOf(session.id)).toMatchObject({ status: 'refunded' });
    expect(await paymentOf(session.id)).toMatchObject({ status: 'refunded' });
    expect(await ledger(session.id, 'payment')).toBe(1);
    expect(await ledger(session.id, 'refund')).toBe(1);
  });
});

describe('live without credentials', () => {
  it('answers 503 payments_unavailable and never falls back to the simulator', async () => {
    const m = await liveMerchant();
    const gws = ctx().gateways;
    vi.mocked(gws.pix).mockImplementationOnce(() => {
      throw new AppError('payments_unavailable', 'Pix is not enabled for live mode yet.', 503);
    });
    const r = await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'brl' });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('payments_unavailable');
    expect(r.raw.toLowerCase()).not.toContain('mangofy');
  });
});
