import { randomInt } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CheckoutPublicSchema,
  PIX_TEST_DOCUMENTS,
  PaymentSessionSchema,
  PixChargePageSchema,
  WebhookEventPayloadSchema,
  type Mode,
} from '@cashew/shared';
import { setAccountBlocked } from '../src/modules/admin/blocking.js';
import { reconcileCharge, sweepPix } from '../src/modules/checkout/pix.js';
import { ApiClient, Client, approvedUser, createApiKey, makeApp, tamper, type TestCtx } from './helpers.js';

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

const ctx = () => t.app.ctx;
const DOC = { paid: '52998224725', expired: '11144477735', med: '39053344705', unavailable: '16899535009' };
/** A merchant with a test key (`api` is its server) and a webhook endpoint listening to payments. */
async function merchant(mode: Mode = 'test') {
  const u = await approvedUser(t);
  const secret = await createApiKey(u.c, mode);
  const hook = await u.c.post('/api/developers/webhooks', {
    url: 'https://hooks.example.com/cashew',
    events: ['payment.succeeded', 'payment.failed', 'payment.refunded'],
    mode,
  });
  return { ...u, secret, api: new ApiClient(t.app, secret), accountId: u.session.account.id as string, hook };
}
/** A valid CPF nobody used before in this file (the per-document limit counts them), never one of the documented test numbers. */
function freshCpf(): string {
  for (;;) {
    const d = Array.from({ length: 9 }, () => randomInt(0, 10));
    for (const n of [9, 10]) {
      const sum = d.reduce((acc, v, i) => acc + v * (n + 1 - i), 0);
      d.push(((sum * 10) % 11) % 10);
    }
    const cpf = d.join('');
    if (!/^(\d)\1{10}$/.test(cpf) && !PIX_TEST_DOCUMENTS.some((x) => x.document === cpf)) return cpf;
  }
}
const customerFor = (taxId: string, over: Record<string, unknown> = {}) => ({ name: 'Rita Almeida', taxId, ...over });
const pix = (api: ApiClient, over: Record<string, unknown> = {}, headers?: Record<string, string>) =>
  api.post(
    '/v1/payment-sessions',
    {
      amount: 10_000,
      currency: 'brl',
      paymentMethod: 'pix',
      customerEmail: 'rita@example.com.br',
      customer: customerFor(freshCpf()),
      ...over,
    },
    headers,
  );
const hostedBody = (over: Record<string, unknown> = {}) => ({
  name: 'Rita Almeida',
  taxId: freshCpf(),
  email: 'rita@example.com.br',
  ...over,
});
const chargeOf = (sessionId: string) =>
  t.db.one<{
    id: string;
    status: string;
    failure_code: string | null;
    copy_paste: string | null;
    qr_image: string | null;
    provider: string;
    flag: string | null;
    refund_id: string | null;
  }>('SELECT * FROM pix_charges WHERE session_id = ? ORDER BY created_at DESC, id DESC LIMIT 1', sessionId);
/** Moves the simulator's clock: every charge that waits is checked as if `seconds` had passed. */
const later = (seconds: number) => sweepPix(ctx(), new Date(Date.now() + seconds * 1000));
const paymentOf = (id: string) =>
  t.db.one<{
    status: string;
    method: string;
    currency: string;
    amount: string;
    fee: string;
    net: string;
    vat_amount: string;
    customer_total: string | null;
  }>('SELECT status, method, currency, amount, fee, net, vat_amount, customer_total FROM payments WHERE id = ?', id);
const count = async (sql: string, ...p: (string | number)[]) => Number((await t.db.one<{ n: string }>(sql, ...p))!.n);

describe('Pix through the API (test mode: the simulator)', () => {
  it('creates the session AND the code: open + pix.pending with the code to pay, and no payment yet', async () => {
    const m = await merchant();
    const r = await pix(m.api, { description: 'Curso online', metadata: { order: '42' } });
    expect(r.status).toBe(201);
    const s = PaymentSessionSchema.parse(r.body);
    expect(s).toMatchObject({ amount: 10_000, currency: 'BRL', status: 'open', paymentMethods: ['pix'], mode: 'test' });
    expect(s.pix).toMatchObject({ status: 'pending', amount: 10_000, paidAt: null, refundedAt: null, failureCode: null });
    expect(s.pix!.copyPaste).toMatch(/^CASHEW-TEST-PIX-NOT-PAYABLE-/);
    expect(Date.parse(s.pix!.expiresAt)).toBeGreaterThan(Date.now());
    expect(await paymentOf(s.id)).toBeFalsy(); // a waiting Pix code is a session, never a payment (ADR-0010)
    const again = (await m.api.get(`/v1/payment-sessions/${s.id}`)).body;
    expect(again.pix.status).toBe('pending');
    expect(again).not.toHaveProperty('mbway');
    expect(JSON.stringify(again)).not.toContain('qrImage'); // the merchant's object has the code, the QR image is for the hosted page
  });

  it('paid: the payment is booked on the amount (no tax on top), the ledger has the sale and the fee, the code is erased, and payment.succeeded carries the pix object', async () => {
    const m = await merchant();
    const s = (await pix(m.api)).body;
    await later(6);
    const got = (await m.api.get(`/v1/payment-sessions/${s.id}`)).body;
    expect(got).toMatchObject({ status: 'succeeded', paymentMethod: 'pix', pix: { status: 'paid', failureCode: null, copyPaste: null } });
    expect(got.pix.paidAt).not.toBeNull();
    const p = (await paymentOf(s.id))!;
    expect(p).toMatchObject({ status: 'succeeded', method: 'pix', currency: 'BRL', amount: 10_000, vat_amount: 0, customer_total: null });
    expect(Number(p.fee)).toBeGreaterThan(0);
    expect(Number(p.net)).toBe(10_000 - Number(p.fee));
    const ledger = await t.db.all<{ type: string; amount: string; currency: string }>(
      'SELECT type, amount, currency FROM ledger_entries WHERE ref_id = ? ORDER BY id',
      s.id,
    );
    expect(ledger.map((l) => [l.type, Number(l.amount), l.currency])).toEqual([
      ['payment', 10_000, 'BRL'],
      ['fee', -Number(p.fee), 'BRL'],
    ]);
    // the code is not kept once the charge left `pending`
    expect(await chargeOf(s.id)).toMatchObject({ status: 'paid', copy_paste: null, qr_image: null });
    // the BRL balance exists next to the others
    const balances = (await m.c.get('/api/balances?mode=test')).body;
    expect(JSON.stringify(balances)).toContain('BRL');
    // the dashboard payment is a Pix payment in BRL, with the charge's state
    const list = (await m.c.get('/api/payments?mode=test')).body.data;
    expect(list.find((x: { id: string }) => x.id === s.id)).toMatchObject({
      method: 'pix',
      currency: 'BRL',
      amount: 10_000,
      status: 'succeeded',
      pixStatus: 'paid',
      cardBrand: null,
    });
    expect((await m.c.get(`/api/payments/${s.id}`)).body.pixStatus).toBe('paid');
    // exactly one outbound event, with the documented object
    const ev = await t.db.all<{ type: string; payload: string }>(
      'SELECT type, payload FROM webhook_events WHERE account_id = ?',
      m.accountId,
    );
    expect(ev.map((e) => e.type)).toEqual(['payment.succeeded']);
    const payload = WebhookEventPayloadSchema.parse(JSON.parse(ev[0]!.payload));
    expect(payload.data.object).toMatchObject({
      id: s.id,
      status: 'succeeded',
      currency: 'BRL',
      paymentMethod: 'pix',
      pix: { status: 'paid', copyPaste: null },
    });
  });

  it('checking again (a poll, the sweeper, a second process) never books twice', async () => {
    const m = await merchant();
    const s = (await pix(m.api)).body;
    const c = (await chargeOf(s.id))!;
    const at = new Date(Date.now() + 6000);
    const results = await Promise.all([
      reconcileCharge(ctx(), c.id, at),
      reconcileCharge(ctx(), c.id, at),
      reconcileCharge(ctx(), c.id, at),
    ]);
    expect(results.filter((r) => r === 'paid')).toHaveLength(1);
    await later(7);
    expect(await count("SELECT COUNT(*) AS n FROM ledger_entries WHERE ref_id = ? AND type = 'payment'", s.id)).toBe(1);
    expect(await count('SELECT COUNT(*) AS n FROM webhook_events WHERE account_id = ?', m.accountId)).toBe(1);
  });

  it('nobody pays: the code expires after 2 minutes, no payment and no money, the link stays open and a NEW code can follow (hosted page)', async () => {
    const m = await merchant();
    const s = (await pix(m.api, { customer: customerFor(DOC.expired) })).body;
    await later(60);
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.pix.status).toBe('pending');
    await later(121);
    const got = (await m.api.get(`/v1/payment-sessions/${s.id}`)).body;
    expect(got).toMatchObject({ status: 'open', pix: { status: 'expired', failureCode: 'pix_expired', copyPaste: null } });
    expect(await paymentOf(s.id)).toBeFalsy();
    expect(await count('SELECT COUNT(*) AS n FROM ledger_entries WHERE ref_id = ?', s.id)).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM webhook_events WHERE account_id = ?', m.accountId)).toBe(0); // nothing happened that is a payment event
    expect(await chargeOf(s.id)).toMatchObject({ status: 'expired', copy_paste: null, qr_image: null });
    // the customer comes back to the same link and asks for a new code
    const page = new Client(t.app, { ip: '203.0.113.5' });
    const second = await page.post(`/api/checkout/${s.id}/pix`, hostedBody());
    expect(second.status).toBe(200);
    expect(second.body.pix.status).toBe('pending');
    await later(121 + 6);
    expect((await page.get(`/api/checkout/${s.id}/status`)).body).toMatchObject({ status: 'succeeded', pix: { status: 'paid' } });
  });

  it('the "unavailable" test document: 503 processor_unavailable and NOTHING is created', async () => {
    const m = await merchant();
    const before = await count('SELECT COUNT(*) AS n FROM checkout_sessions WHERE account_id = ?', m.accountId);
    const r = await pix(m.api, { customer: customerFor(DOC.unavailable) });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('processor_unavailable');
    expect(await count('SELECT COUNT(*) AS n FROM checkout_sessions WHERE account_id = ?', m.accountId)).toBe(before);
    expect(await count('SELECT COUNT(*) AS n FROM pix_charges WHERE account_id = ?', m.accountId)).toBe(0);
  });

  it('the "MED" test document: paid, then the bank takes it back: a provider chargeback opens, the payment stays succeeded, the charge is MED', async () => {
    const m = await merchant();
    const s = (await pix(m.api, { customer: customerFor(DOC.med) })).body;
    await later(6);
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.pix.status).toBe('paid');
    await later(21);
    const got = (await m.api.get(`/v1/payment-sessions/${s.id}`)).body;
    expect(got).toMatchObject({ status: 'succeeded', pix: { status: 'med' } });
    expect(await paymentOf(s.id)).toMatchObject({ status: 'succeeded', method: 'pix' });
    const cb = await t.db.one<{ source: string; provider: string; provider_ref: string; status: string; amount: string; currency: string }>(
      'SELECT source, provider, provider_ref, status, amount, currency FROM chargebacks WHERE payment_id = ?',
      s.id,
    );
    expect(cb).toMatchObject({ source: 'provider', provider: 'pix', status: 'needs_response', amount: 10_000, currency: 'BRL' });
    expect(cb!.provider_ref).toBe((await chargeOf(s.id))!.id);
    // asking again changes nothing (one chargeback, one debit)
    await later(60);
    expect(await count('SELECT COUNT(*) AS n FROM chargebacks WHERE payment_id = ?', s.id)).toBe(1);
    // and a payment that has a chargeback cannot be refunded
    expect((await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, {})).body.error.code).toBe('payment_not_refundable');
    // the dashboard shows it as MED
    const list = (await m.c.get('/api/payments?mode=test')).body.data;
    expect(list.find((x: { id: string }) => x.id === s.id)).toMatchObject({ method: 'pix', pixStatus: 'med', status: 'succeeded' });
  });

  it('refund: whole amount only, asked at once and confirmed later; the money leaves the balance on the confirmation; one refund event with the id given at the request', async () => {
    const m = await merchant();
    const s = (await pix(m.api)).body;
    // not paid yet: nothing to refund
    expect((await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, {})).body.error.code).toBe('payment_not_refundable');
    await later(6);
    // a part of it is refused: Pix is refunded in full
    const partial = await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, { amount: 5_000 });
    expect(partial.status).toBe(400);
    expect(partial.body.error.code).toBe('validation_error');
    const asked = await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, {});
    expect(asked.status).toBe(201);
    expect(asked.body).toMatchObject({ paymentId: s.id, amount: 10_000, currency: 'BRL', status: 'pending' });
    expect(asked.body.id).toMatch(/^ref_/);
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body).toMatchObject({
      status: 'succeeded',
      pix: { status: 'refund_requested' },
    });
    expect(await paymentOf(s.id)).toMatchObject({ status: 'succeeded' });
    expect(await count("SELECT COUNT(*) AS n FROM ledger_entries WHERE ref_id = ? AND type = 'refund'", s.id)).toBe(0);
    // a second request while the first is processed
    expect((await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, {})).body.error.code).toBe('payment_not_refundable');
    await later(10);
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body).toMatchObject({ status: 'refunded', pix: { status: 'refunded' } });
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.pix.refundedAt).not.toBeNull();
    expect(await paymentOf(s.id)).toMatchObject({ status: 'refunded', net: 0 });
    const refunds = await t.db.all<{ amount: string }>("SELECT amount FROM ledger_entries WHERE ref_id = ? AND type = 'refund'", s.id);
    expect(refunds.map((r) => Number(r.amount))).toEqual([-10_000]);
    await later(60); // nothing more happens
    expect(await count("SELECT COUNT(*) AS n FROM ledger_entries WHERE ref_id = ? AND type = 'refund'", s.id)).toBe(1);
    const ev = await t.db.all<{ type: string; payload: string }>(
      'SELECT type, payload FROM webhook_events WHERE account_id = ? ORDER BY created_at, id',
      m.accountId,
    );
    expect(ev.map((e) => e.type)).toEqual(['payment.succeeded', 'payment.refunded']);
    expect(JSON.parse(ev[1]!.payload).data.object).toMatchObject({
      id: asked.body.id,
      paymentId: s.id,
      amount: 10_000,
      currency: 'BRL',
      fullyRefunded: true,
    });
    // refunded money is not refundable again
    expect((await m.api.post(`/v1/payment-sessions/${s.id}/refunds`, {})).body.error.code).toBe('payment_not_refundable');
  });

  it('the dashboard can ask for the refund of a Pix payment too (same rules)', async () => {
    const m = await merchant();
    const s = (await pix(m.api)).body;
    await later(6);
    const r = await m.c.post(`/api/payments/${s.id}/refund`, {});
    expect(r.status).toBe(200);
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.pix.status).toBe('refund_requested');
  });

  it('the Idempotency-Key returns the same session (and the same code) instead of generating two', async () => {
    const m = await merchant();
    const h = { 'idempotency-key': 'pix-order-1042' };
    const same = { customer: customerFor(freshCpf()) };
    const a = await pix(m.api, same, h);
    const b = await pix(m.api, same, h);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body.id).toBe(a.body.id);
    expect(await count('SELECT COUNT(*) AS n FROM pix_charges WHERE account_id = ?', m.accountId)).toBe(1);
  });
});

describe('what is (not) kept about the payer', () => {
  it('stores no name, document or e-mail, writes none to the audit trail or the logs, and never echoes them in an error', async () => {
    const seen: string[] = [];
    const spies = (['info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(ctx().log, level).mockImplementation(
        ((...a: unknown[]) =>
          // The server's own request line is built by the production logger's serializers (method, redacted URL, host, IP: never a body, see logging.test.ts);
          // under test the raw request object is what reaches the spy, so it is left out here and everything OUR code logs is checked.
          void seen.push(JSON.stringify(a, (k, v) => (k === 'req' || k === 'res' ? undefined : v)))) as never,
      ),
    );
    try {
      const cpf = freshCpf();
      const m = await merchant();
      const s = (
        await pix(m.api, {
          customerEmail: 'maria.secreta@example.com.br',
          customer: { name: 'Maria Secreta Silva', taxId: cpf, phone: '(11) 91234-5678' },
        })
      ).body;
      await later(6);
      await pix(m.api, { customer: { name: 'Maria Secreta Silva', taxId: cpf.slice(0, 10) + '0' } }); // a bad one on purpose
      const rows = JSON.stringify(await t.db.all('SELECT * FROM pix_charges WHERE session_id = ?', s.id));
      const audit = JSON.stringify(await t.db.all('SELECT * FROM audit_log WHERE account_id = ?', m.accountId));
      const sessionRow = JSON.stringify(await t.db.all('SELECT * FROM checkout_sessions WHERE id = ?', s.id));
      const events = JSON.stringify(await t.db.all('SELECT payload FROM webhook_events WHERE account_id = ?', m.accountId));
      for (const [where, text] of [
        ['pix_charges', rows],
        ['audit', audit],
        ['logs', seen.join('\n')],
      ] as const)
        for (const secret of ['Maria Secreta', 'maria.secreta', cpf, '91234-5678', '912345678'])
          expect(text, `${where}: ${secret}`).not.toContain(secret);
      // the session keeps the merchant's own e-mail (it always did); the payment event shows only what the session object always shows
      expect(sessionRow).toContain('maria.secreta@example.com.br');
      expect(events).not.toContain('Maria Secreta');
      expect(events).not.toContain(cpf);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

describe('validation: Pix has its own error codes', () => {
  it('USD is refused with pix_currency_must_be_brl, and BRL without Pix with brl_requires_pix', async () => {
    const m = await merchant();
    const usd = await pix(m.api, { currency: 'usd' });
    expect(usd.status).toBe(400);
    expect(usd.body.error.code).toBe('pix_currency_must_be_brl');
    const card = await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'brl', paymentMethod: 'card' });
    expect(card.status).toBe(400);
    expect(card.body.error.code).toBe('brl_requires_pix');
    const cards = await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'brl', paymentMethods: ['card', 'pix'] });
    expect(cards.status).toBe(400);
    const mb = await m.api.post('/v1/payment-sessions', {
      amount: 5000,
      currency: 'brl',
      paymentMethod: 'mbway',
      customer: { name: 'Rita', phone: '912345678', taxId: '123456789' },
    });
    expect(mb.status).toBe(400);
  });
  it('a bad CPF is pix_tax_id_invalid and a bad phone is pix_phone_invalid; neither is echoed back', async () => {
    const m = await merchant();
    const tax = await pix(m.api, { customer: customerFor('52998224724') });
    expect(tax.status).toBe(400);
    expect(tax.body.error.code).toBe('pix_tax_id_invalid');
    expect(tax.raw).not.toContain('52998224724');
    const phone = await pix(m.api, { customer: customerFor(freshCpf(), { phone: '12345' }) });
    expect(phone.status).toBe(400);
    expect(phone.body.error.code).toBe('pix_phone_invalid');
    expect(phone.raw).not.toContain('12345"');
  });
  it('accepts a CNPJ (also with punctuation) and a Brazilian mobile phone', async () => {
    const m = await merchant();
    const r = await pix(m.api, { customer: customerFor('11.222.333/0001-81', { phone: '+55 (11) 91234-5678' }) });
    expect(r.status).toBe(201);
  });
  it('Pix without a customer, without any e-mail, both method fields, a customer on a card link and unknown methods are plain validation errors', async () => {
    const m = await merchant();
    for (const body of [{ customer: undefined }, { customerEmail: undefined }, { paymentMethods: ['pix'] }, { paymentMethod: 'paypal' }]) {
      const r = await pix(m.api, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error.code).toBe('validation_error');
    }
    const card = await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'usd', customer: customerFor(freshCpf()) });
    expect(card.status).toBe(400);
  });
  it('USD and EUR links are exactly as before: no pix field on the session', async () => {
    const m = await merchant();
    for (const currency of ['usd', 'eur']) {
      const r = await m.api.post('/v1/payment-sessions', { amount: 5000, currency });
      expect(r.status).toBe(201);
      expect(r.body).not.toHaveProperty('pix');
      expect(r.body).not.toHaveProperty('paymentMethods');
    }
  });
});

describe('the hosted checkout of a BRL link', () => {
  it('offers Pix only: the code is asked for on the page, test documents are shown in test mode, and the card endpoints answer "not found"', async () => {
    const m = await merchant();
    const s = (await m.api.post('/v1/payment-sessions', { amount: 4_999, currency: 'brl', description: 'Camiseta' })).body; // BRL → Pix by default
    expect(s).toMatchObject({ paymentMethods: ['pix'], pix: null, status: 'open', currency: 'BRL' });
    const page = new Client(t.app, { ip: '203.0.113.7' });
    const dto = CheckoutPublicSchema.parse((await page.get(`/api/checkout/${s.id}`)).body);
    expect(dto).toMatchObject({
      paymentMethods: ['pix'],
      pix: null,
      currency: 'BRL',
      hasCustomerEmail: false,
      testCards: null,
      clientSecret: null,
    });
    expect(dto.pixTestDocuments?.map((d) => d.document)).toEqual(PIX_TEST_DOCUMENTS.map((d) => d.document));
    expect((await page.post(`/api/checkout/${s.id}/sandbox-confirm`, { scenario: 'success' })).status).toBe(404);
    expect((await page.post(`/api/checkout/${s.id}/mbway`, { name: 'Rita', phone: '912345678', taxId: '123456789' })).status).toBe(404);
    // asks for the code: the page gets the QR image and the code
    const start = await page.post(`/api/checkout/${s.id}/pix`, hostedBody());
    expect(start.status).toBe(200);
    expect(start.body).toMatchObject({ status: 'open', pix: { status: 'pending', amount: 4_999 } });
    expect(start.body.pix.qrImage).toMatch(/^data:image\/png;base64,/);
    expect(start.body.pix.copyPaste).toMatch(/^CASHEW-TEST-PIX/);
    // the page polls
    expect((await page.get(`/api/checkout/${s.id}/status`)).body.pix.status).toBe('pending');
    await later(6);
    const done = (await page.get(`/api/checkout/${s.id}/status`)).body;
    expect(done).toMatchObject({ status: 'succeeded', pix: { status: 'paid', copyPaste: null, qrImage: null } });
    // the receipt page keeps rendering with no code on it
    expect(CheckoutPublicSchema.parse((await page.get(`/api/checkout/${s.id}`)).body)).toMatchObject({
      status: 'succeeded',
      pix: { status: 'paid' },
    });
  });
  it('asks for an e-mail only when the link has none', async () => {
    const m = await merchant();
    const none = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'brl' })).body;
    const page = new Client(t.app, { ip: '203.0.113.8' });
    const noEmail = await page.post(`/api/checkout/${none.id}/pix`, { name: 'Rita Almeida', taxId: freshCpf() });
    expect(noEmail.status).toBe(400);
    expect(noEmail.body.error.fields).toHaveProperty(['customer.email']);
    const has = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'brl', customerEmail: 'rita@example.com.br' })).body;
    expect(CheckoutPublicSchema.parse((await page.get(`/api/checkout/${has.id}`)).body).hasCustomerEmail).toBe(true);
    expect((await page.post(`/api/checkout/${has.id}/pix`, { name: 'Rita Almeida', taxId: freshCpf() })).status).toBe(200);
  });
  it('one code can wait at a time: a second request while the first can still be paid is a 409', async () => {
    const m = await merchant();
    const s = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'brl' })).body;
    const page = new Client(t.app, { ip: '203.0.113.9' });
    expect((await page.post(`/api/checkout/${s.id}/pix`, hostedBody({ taxId: DOC.expired }))).status).toBe(200);
    expect((await page.post(`/api/checkout/${s.id}/pix`, hostedBody())).status).toBe(409);
  });
  it('validates what the customer types with the same codes, requires an Origin, and treats malformed ids as unknown', async () => {
    const m = await merchant();
    const s = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'brl' })).body;
    const page = new Client(t.app, { ip: '203.0.113.10' });
    expect((await page.post(`/api/checkout/${s.id}/pix`, hostedBody({ taxId: '123' }))).body.error.code).toBe('pix_tax_id_invalid');
    expect((await page.post(`/api/checkout/${s.id}/pix`, hostedBody({ phone: '1234' }))).body.error.code).toBe('pix_phone_invalid');
    expect((await page.post(`/api/checkout/${s.id}/pix`, hostedBody({ extra: 1 }))).status).toBe(400);
    expect((await new Client(t.app, { origin: 'https://evil.example' }).post(`/api/checkout/${s.id}/pix`, hostedBody())).status).toBe(403);
    expect((await page.post('/api/checkout/pay_short/pix', hostedBody())).status).toBe(404);
    // a card link has no Pix endpoint
    const card = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'usd' })).body;
    expect((await page.post(`/api/checkout/${card.id}/pix`, hostedBody())).status).toBe(404);
  });
  it('limits how often a link and a document can ask for a code (429)', async () => {
    const m = await merchant();
    // one link: five codes an hour (each earlier one expired, so none is waiting)
    const s = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'brl' })).body;
    const page = new Client(t.app, { ip: '203.0.113.11' });
    const cpf = freshCpf();
    for (let i = 0; i < 5; i++) {
      const r = await page.post(`/api/checkout/${s.id}/pix`, hostedBody({ taxId: cpf }));
      expect(r.status).toBe(200);
      await tamper(
        t,
        "UPDATE pix_charges SET status = 'expired', failure_code = 'pix_expired', copy_paste = NULL, qr_image = NULL WHERE session_id = ?",
        s.id,
      );
    }
    const sixth = await page.post(`/api/checkout/${s.id}/pix`, hostedBody({ taxId: cpf }));
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('rate_limited');
    expect(sixth.headers['retry-after']).toBeDefined();
    // one document: ten codes an hour across links
    const doc = freshCpf();
    for (let i = 0; i < 10; i++) expect((await pix(m.api, { customer: customerFor(doc) })).status).toBe(201);
    const eleventh = await pix(m.api, { customer: customerFor(doc) });
    expect(eleventh.status).toBe(429);
    expect(eleventh.raw).not.toContain(doc);
  });
  it("a blocked merchant's link cannot be paid any more (ADR-0016), but one already paid keeps rendering", async () => {
    const m = await merchant();
    const open = (await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'brl' })).body;
    const paid = (await pix(m.api)).body;
    await later(6);
    await setAccountBlocked(ctx(), { id: 'stf_pix_test_0000000000', ip: null, userAgent: null }, m.accountId, { reason: 'test' });
    const page = new Client(t.app, { ip: '203.0.113.12' });
    expect((await page.get(`/api/checkout/${open.id}`)).status).toBe(404);
    expect((await page.post(`/api/checkout/${open.id}/pix`, hostedBody())).status).toBe(404);
    expect((await page.get(`/api/checkout/${paid.id}`)).status).toBe(200);
    expect((await m.api.post('/v1/payment-sessions', { amount: 5000, currency: 'brl' })).status).toBe(403);
    await setAccountBlocked(ctx(), { id: 'stf_pix_test_0000000000', ip: null, userAgent: null }, m.accountId, null);
  });
  it('a Pix code that can still be paid keeps its link open, and a link whose time is over cannot start a new code', async () => {
    const m = await merchant();
    const s = (await pix(m.api, { customer: customerFor(DOC.expired) })).body;
    // the link's own 24 hours are over, but the code is still valid: the link stays open and is not expired by the sweeper
    await tamper(t, 'UPDATE checkout_sessions SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), s.id);
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body.status).toBe('open');
    await later(121); // the code ends...
    expect((await m.api.get(`/v1/payment-sessions/${s.id}`)).body).toMatchObject({ status: 'expired', pix: { status: 'expired' } });
    // ...and the link with it; no new code can be started
    const page = new Client(t.app, { ip: '203.0.113.13' });
    expect((await page.post(`/api/checkout/${s.id}/pix`, hostedBody())).status).toBe(409);
  });
});

describe('the Pix list of the dashboard', () => {
  it('shows every state; pending and expired never count as payments, KPIs or balances', async () => {
    const m = await merchant();
    const paid = (await pix(m.api, { description: 'pago' })).body;
    const waiting = (await pix(m.api, { description: 'aguardando', customer: customerFor(DOC.expired) })).body;
    await later(6);
    const list = PixChargePageSchema.parse((await m.c.get('/api/pix-charges?mode=test')).body);
    const byId = Object.fromEntries(list.data.map((r) => [r.id, r]));
    expect(byId[paid.id]).toMatchObject({ pixStatus: 'paid', hasPayment: true, amount: 10_000, currency: 'BRL', description: 'pago' });
    expect(byId[waiting.id]).toMatchObject({ pixStatus: 'pending', hasPayment: false, fee: 0, net: 0 });
    // the ordinary list knows only the payment
    const payments = (await m.c.get('/api/payments?mode=test')).body.data.map((p: { id: string }) => p.id);
    expect(payments).toContain(paid.id);
    expect(payments).not.toContain(waiting.id);
    const overview = (await m.c.get('/api/overview?mode=test&days=7')).body;
    const brl = overview.currencies.find((c: { currency: string }) => c.currency === 'BRL');
    expect(brl).toMatchObject({ succeededCount: 1, failedCount: 0 });
    expect(brl.methods.map((x: { method: string }) => x.method)).toEqual(['pix']);
    // filters
    expect((await m.c.get('/api/pix-charges?mode=test&status=pending')).body.data.map((r: { id: string }) => r.id)).toEqual([waiting.id]);
    expect((await m.c.get('/api/pix-charges?mode=test&q=aguardando')).body.data.map((r: { id: string }) => r.id)).toEqual([waiting.id]);
    expect((await m.c.get('/api/pix-charges?mode=test&status=refunded')).body.data).toEqual([]);
    expect((await m.c.get('/api/payments?mode=test&method=pix')).body.data.map((p: { id: string }) => p.id)).toEqual([paid.id]);
    expect((await m.c.get('/api/payments?mode=test&currency=BRL')).body.data.map((p: { id: string }) => p.id)).toEqual([paid.id]);
  });
});
