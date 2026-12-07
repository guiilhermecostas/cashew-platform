import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { customerFieldsOf } from '../src/modules/checkout/pix.js';
import {
  PixPartnerClient,
  PixPartnerGateway,
  answerOf,
  checkPixCredentials,
  lookupOf,
  ipForPartner,
  partnerTime,
  refusedFields,
} from '../src/modules/gateway/pix/partner.js';
import { GatewayError } from '../src/modules/gateway/types.js';
import { startFakePixPartner, type FakePixPartner } from './fake-pix-partner.js';

/** The partner's name, built from pieces so that no source file of the platform contains it. */
const PARTNER = ['man', 'go', 'fy'].join('');
const CREDS = { authorization: 'auth-token-123456', storeCode: 'store-code-654321' };
const CHARGE = {
  sessionId: 'pay_AAAAAAAAAAAAAAAAAAAAAA',
  accountId: 'acct_x',
  mode: 'live' as const,
  amount: 10_000,
  description: 'Online course',
  customer: { name: 'Maria Cliente', email: 'maria@example.com', taxId: '52998224725', phone: null as string | null },
  ip: null as string | null,
  postbackUrl: 'https://app.example/webhooks/pix/pxc_AAAAAAAAAAAAAAAAAAAAAA.sig',
  expiresInDays: 1,
  now: new Date('2026-06-12T12:00:00.000Z'),
};
const failure = async (p: Promise<unknown>): Promise<GatewayError> => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(GatewayError);
    return e as GatewayError;
  }
  throw new Error('expected a GatewayError');
};

let fake: FakePixPartner;
beforeAll(async () => {
  fake = await startFakePixPartner();
});
afterAll(async () => {
  await fake.close();
});
beforeEach(() => {
  fake.mode = {};
  fake.calls.length = 0;
});
const client = (over: { timeoutMs?: number } = {}) => new PixPartnerClient(CREDS, { baseUrl: fake.url, ...over });

describe('the payment partner client: creating a charge', () => {
  it('sends the documented request: both credentials as headers, the amount in centavos, our session id as the reference, only what was given', async () => {
    const r = await client().createCharge(CHARGE);
    expect(r.providerRef).toMatch(/^pay[0-9a-f]{12}$/);
    expect(r.copyPaste).toMatch(/^000201/);
    expect(r.qrImage).toMatch(/^data:image\/png;base64,/);
    const c = fake.calls[0]!;
    expect(c.method).toBe('POST');
    expect(c.path).toBe('/api/v1/payment');
    expect(c.headers['authorization']).toBe(CREDS.authorization);
    expect(c.headers['store-code']).toBe(CREDS.storeCode);
    expect(c.headers['content-type']).toBe('application/json');
    expect(c.body).toEqual({
      external_code: CHARGE.sessionId,
      payment_method: 'pix',
      payment_format: 'regular',
      installments: 1,
      payment_amount: 10_000,
      shipping_amount: 0,
      postback_url: CHARGE.postbackUrl,
      items: [
        { code: CHARGE.sessionId, name: 'Online course', quantity: 1, price: 10_000, description: 'Online course', digital_flag: true },
      ],
      customer: { email: 'maria@example.com', name: 'Maria Cliente', document: '52998224725' },
      pix: { expires_in_days: 1 },
    });
  });

  it('adds the phone and the IP address when they are known, and names an undescribed charge "Payment"', async () => {
    await client().createCharge({
      ...CHARGE,
      description: null,
      customer: { ...CHARGE.customer, phone: '5511912345678' },
      ip: '203.0.113.10',
    });
    const b = fake.calls[0]!.body as { customer: Record<string, string>; items: Array<{ name: string }> };
    expect(b.customer).toMatchObject({ phone: '5511912345678', ip: '203.0.113.10' });
    expect(b.items[0]!.name).toBe('Payment');
  });

  it('reads the expiry as Brasília time (UTC-3), or as it is when it carries a zone, and falls back to the lifetime we asked for', async () => {
    expect((await client().createCharge(CHARGE)).expiresAt).toBe('2026-06-13T17:02:01.000Z');
    fake.mode.create = 'iso-time';
    expect((await client().createCharge(CHARGE)).expiresAt).toBe('2026-06-13T14:02:01.000Z');
    expect(partnerTime('2026-06-13 14:02:01')).toBe('2026-06-13T17:02:01.000Z');
    expect(partnerTime('not a date')).toBeNull();
    expect(partnerTime(null)).toBeNull();
  });

  it('only accepts a raster image as the QR code: anything else is dropped, the copy-and-paste code stays', async () => {
    fake.mode.create = 'bad-qr';
    const r = await client().createCharge(CHARGE);
    expect(r.qrImage).toBeNull();
    expect(r.copyPaste).toMatch(/^000201/);
  });

  it('a refusal that names ONLY the optional phone and address is retried without them: the sale is not lost, and nothing else is dropped', async () => {
    fake.mode.create = '422-optional';
    const r = await client().createCharge({ ...CHARGE, customer: { ...CHARGE.customer, phone: '5511912345678' }, ip: '203.0.113.7' });
    expect(r.providerRef).toMatch(/^pay[0-9a-f]{12}$/);
    const posts = fake.calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(JSON.stringify(posts[0]!.body)).toContain('5511912345678');
    const second = posts[1]!.body as { customer: Record<string, unknown> };
    expect(second.customer).toEqual({ email: 'maria@example.com', name: 'Maria Cliente', document: '52998224725' });
  });

  it('is NOT retried when the refusal names something else too, or when there was no phone or address to drop', async () => {
    fake.mode.create = '422-fields';
    await failure(client().createCharge({ ...CHARGE, customer: { ...CHARGE.customer, phone: '5511912345678' }, ip: '203.0.113.7' }));
    expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    fake.calls.length = 0;
    fake.mode.create = '422-optional';
    const r = await client().createCharge(CHARGE); // nothing optional was sent: it simply works
    expect(r.providerRef).toBeTruthy();
    expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('when the refusal names the extras AND something else, the charge goes once more without the extras and the answer names what is left', async () => {
    fake.mode.create = '422-mixed';
    const e = await failure(
      client().createCharge({ ...CHARGE, customer: { ...CHARGE.customer, phone: '5511912345678' }, ip: '203.0.113.7' }),
    );
    expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(2);
    expect(e.detail).toBe('pix:http_422:payment_amount');
  });

  it('a partner that insists on a phone the payer never gave gets the store’s number, only then, and keeps the address it was given', async () => {
    fake.mode.create = '422-needs-phone';
    const created = await client().createCharge({ ...CHARGE, ip: '203.0.113.7', fallbackPhone: '5511987654321' });
    expect(created.providerRef).toBeTruthy();
    const posts = fake.calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(2); // the first without a phone, the second with the store's
    expect(JSON.stringify(posts[0]!.body)).not.toContain('phone');
    const second = (posts[1]!.body as { customer: Record<string, unknown> }).customer;
    expect(second.phone).toBe('5511987654321');
    expect(second.ip).toBe('203.0.113.7');
  });

  it('a partner that insists on a phone AND an address, with neither known, gets the store’s number and the address the request came from', async () => {
    fake.mode.create = '422-needs-both';
    const created = await client().createCharge({ ...CHARGE, ip: null, fallbackPhone: '5511987654321', fallbackIp: '198.51.100.9' });
    expect(created.providerRef).toBeTruthy();
    const posts = fake.calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(2);
    expect((posts[1]!.body as { customer: Record<string, unknown> }).customer).toMatchObject({
      phone: '5511987654321',
      ip: '198.51.100.9',
    });
    // a payer on IPv6 (not read as an extra): the address is still tried as given when the partner insists on one
    fake.calls.length = 0;
    await client().createCharge({ ...CHARGE, ip: '2804:14d::1', fallbackPhone: '5511987654321' });
    expect((fake.calls.filter((c) => c.method === 'POST').at(-1)!.body as { customer: Record<string, unknown> }).customer.ip).toBe(
      '2804:14d::1',
    );
  });

  it('without a store number to stand in, a phone the partner insists on is still a refusal naming the phone', async () => {
    fake.mode.create = '422-needs-phone';
    const e = await failure(client().createCharge({ ...CHARGE, ip: null }));
    expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(e.detail).toBe('pix:http_422:customer.phone');
  });

  it('a payer’s phone the partner does not like is dropped first, then the store’s number is tried', async () => {
    fake.mode.create = '422-optional';
    const created = await client().createCharge({
      ...CHARGE,
      customer: { ...CHARGE.customer, phone: '5511912345678' },
      ip: null,
      fallbackPhone: '5511987654321',
    });
    expect(created.providerRef).toBeTruthy();
    expect(fake.calls.filter((c) => c.method === 'POST')).toHaveLength(3); // the payer's, the store's, then neither (a partner that reads neither)
  });

  it('only a plain IPv4 address goes to the partner (the ::ffff: form is unwrapped; IPv6 and nonsense are left out)', () => {
    expect(ipForPartner('203.0.113.7')).toBe('203.0.113.7');
    expect(ipForPartner('::ffff:203.0.113.7')).toBe('203.0.113.7');
    for (const bad of ['2804:14d:1234::1', '999.1.1.1', 'localhost', '', null, undefined, '1.2.3']) expect(ipForPartner(bad)).toBeNull();
  });

  it('a refusal tells which fields it did not like (names only, never the partner’s words), and nothing else', async () => {
    fake.mode.create = '422-fields';
    const e = await failure(client().createCharge(CHARGE));
    expect(e.detail).toBe('pix:http_422:customer.document,items.0.name');
    fake.mode.create = '400';
    expect((await failure(client().createCharge(CHARGE))).detail).toBe('pix:http_400');
    expect(refusedFields('{"errors":[{"field":"customer.email"},{"field":"bad name <x>"},{"nope":1}]}')).toEqual(['customer.email']);
    expect(refusedFields('not json')).toEqual([]);
    expect(refusedFields('{"errors":"text"}')).toEqual([]);
  });

  it('only the payer’s details a refusal pointed at are marked: the CPF and the e-mail are never blamed by default', () => {
    expect(customerFieldsOf('pix:http_400')).toEqual({});
    expect(customerFieldsOf('pix:http_422:items.0.name,payment_amount')).toEqual({});
    expect(customerFieldsOf('pix:http_422:customer.document')).toEqual({ 'customer.taxId': 'Check the CPF or CNPJ' });
    expect(Object.keys(customerFieldsOf('pix:http_422:customer.email,customer.phone,customer.name'))).toEqual([
      'customer.email',
      'customer.phone',
      'customer.name',
    ]);
  });

  it.each([
    ['400', 'rejected'],
    ['422', 'rejected'],
    ['422-fields', 'rejected'],
    ['401', 'unavailable'],
    ['403', 'unavailable'],
    ['405', 'unavailable'],
    ['429', 'unavailable'],
    ['500', 'unavailable'],
    ['bad-json', 'unavailable'],
    ['bad-shape', 'unavailable'],
    ['bad-code', 'unavailable'],
    ['huge', 'unavailable'],
    ['redirect', 'unavailable'],
    ['wrong-amount', 'rejected'],
    ['not-pending', 'rejected'],
  ] as const)(
    'maps the partner answer "%s" to a %s error that tells nothing about the partner, the credentials or the payer',
    async (mode, kind) => {
      fake.mode.create = mode;
      const e = await failure(client().createCharge({ ...CHARGE, customer: { ...CHARGE.customer, phone: '5511912345678' } }));
      expect(e.kind).toBe(kind);
      const shown = `${e.message} ${e.detail ?? ''} ${String(e)}`;
      expect(shown).not.toMatch(/LEAK|maria@example|52998224725|5511912345678|sk_live/i);
      expect(shown.toLowerCase()).not.toContain(PARTNER);
      expect(shown).not.toContain(CREDS.authorization);
      expect(shown).not.toContain(CREDS.storeCode);
      expect(e.detail).toMatch(/^pix:/);
    },
  );

  it('says a refused credential or origin in neutral words', async () => {
    fake.mode.create = '401';
    expect((await failure(client().createCharge(CHARGE))).detail).toBe('pix:credentials_or_origin_not_accepted');
  });

  it('treats an answer that never comes as unavailable, within the time allowed', async () => {
    fake.mode.create = 'timeout';
    const t0 = Date.now();
    const e = await failure(client({ timeoutMs: 250 }).createCharge(CHARGE));
    expect(e).toMatchObject({ kind: 'unavailable', detail: 'pix:timeout' });
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('is unavailable when the network is, and wrong credentials never reach a 2xx', async () => {
    const dead = new PixPartnerClient(CREDS, { baseUrl: 'http://127.0.0.1:1' });
    expect(await failure(dead.createCharge(CHARGE))).toMatchObject({ kind: 'unavailable', detail: 'pix:network' });
    const wrong = new PixPartnerClient({ authorization: 'wrong-token-000000', storeCode: CREDS.storeCode }, { baseUrl: fake.url });
    expect((await failure(wrong.createCharge(CHARGE))).kind).toBe('unavailable');
  });
});

describe('the payment partner client: looking a charge up', () => {
  const created = async () => (await client().createCharge(CHARGE)).providerRef;

  it.each([
    ['approved', { state: 'paid', paidAmount: 10_000 }],
    ['pending', { state: 'awaiting' }],
    ['in_process', { state: 'awaiting' }],
    ['in_review', { state: 'awaiting' }],
    ['review_question', { state: 'awaiting' }],
    ['refunded_requested', { state: 'refund_requested' }],
    ['refunded', { state: 'refunded' }],
    ['partial_refunded', { state: 'partial_refund' }],
    ['refunded_error', { state: 'refund_failed' }],
    ['charge_back_requested', { state: 'med' }],
    ['in_dispute', { state: 'med' }],
    ['charge_back', { state: 'med' }],
    ['refused', { state: 'expired', reason: 'pix_canceled' }],
    ['canceled', { state: 'expired', reason: 'pix_canceled' }],
    ['canceled_antifraud', { state: 'expired', reason: 'pix_canceled' }],
    ['expired', { state: 'expired', reason: 'pix_expired' }],
    ['gateway_error', { state: 'unknown', why: expect.stringContaining('status=gateway_error amount=int') }],
    ['system_error', { state: 'unknown', why: expect.stringContaining('status=system_error') }],
    ['', { state: 'unknown', why: expect.stringContaining('status=') }],
    ['a-word-we-have-never-seen', { state: 'unknown', why: expect.stringContaining('status=other') }],
    ['APPROVED', { state: 'paid', paidAmount: 10_000 }],
  ] as const)('reads the status "%s"', async (status, expected) => {
    const code = await created();
    fake.payments.get(code)!.status = status;
    expect(await client().lookup(code)).toEqual(expected);
  });

  it('a charge the partner does not know, an amount that is not whole centavos, and an answer about another payment never book anything', async () => {
    expect(await client().lookup('pay-does-not-exist')).toEqual({ state: 'unknown', why: 'http_404' });
    const code = await created();
    fake.payments.get(code)!.status = 'approved';
    fake.mode.lookup = 'float-amount';
    expect(await client().lookup(code)).toEqual({
      state: 'unknown',
      why: expect.stringMatching(/^status=approved amount=fraction keys=.*payment_code/),
    });
    fake.mode.lookup = 'wrong-id';
    expect(await failure(client().lookup(code))).toMatchObject({ kind: 'rejected', detail: 'pix:id_mismatch' });
  });

  it('reads the answer the partner really gives: the payment wrapped in `data`; the bare shape still works', async () => {
    const code = await created();
    fake.payments.get(code)!.status = 'approved';
    fake.mode.lookup = 'wrapped';
    expect(await client().lookup(code)).toEqual({ state: 'paid', paidAmount: CHARGE.amount });
    fake.payments.get(code)!.status = 'pending';
    expect(await client().lookup(code)).toEqual({ state: 'awaiting' });
    fake.mode.lookup = '200';
    fake.payments.get(code)!.status = 'approved';
    expect(await client().lookup(code)).toEqual({ state: 'paid', paidAmount: CHARGE.amount });
    // still careful inside the wrapper: another payment's answer, or a fraction of a centavo, books nothing
    fake.mode.lookup = 'wrong-id';
    expect(await failure(client().lookup(code))).toMatchObject({ detail: 'pix:id_mismatch' });
    // a wrapper with a shape we do not know is "not understood", and the log line names the fields INSIDE it
    fake.mode.lookup = 'wrapped-odd';
    expect(await client().lookup(code)).toEqual({ state: 'unknown', why: 'status=none amount=none keys=data data_keys=state,total' });
  });

  it('answerOf only unwraps a plain object under `data` when the top level has no status of its own', () => {
    expect(answerOf({ data: { payment_status: 'approved' } })).toEqual({ payment_status: 'approved' });
    expect(answerOf({ payment_status: 'pending', data: { payment_status: 'approved' } })).toEqual({
      payment_status: 'pending',
      data: { payment_status: 'approved' },
    });
    for (const odd of [{ data: [1] }, { data: 'x' }, { data: null }, [], 'x', null, 7]) expect(answerOf(odd)).toEqual(odd);
  });

  it('refuses a reference that is not a plain token before it goes into a path, and maps trouble to unavailable', async () => {
    for (const bad of ['', '../x', 'a/b', 'a b', 'a?b', 'x'.repeat(101)])
      expect((await failure(client().lookup(bad))).detail).toBe('pix:bad_ref');
    expect(fake.calls).toHaveLength(0);
    const code = await created();
    fake.mode.lookup = '500';
    expect((await failure(client().lookup(code))).kind).toBe('unavailable');
    fake.mode.lookup = 'bad-json';
    expect((await failure(client().lookup(code))).kind).toBe('unavailable');
  });

  it('lookupOf is the whole table: a paid charge with no amount reported is paid with an unknown amount', () => {
    expect(lookupOf('approved', null)).toEqual({ state: 'paid', paidAmount: null });
    expect(lookupOf(undefined, undefined)).toEqual({ state: 'unknown' });
  });
});

describe('the payment partner client: refunding', () => {
  it('asks for the whole refund and says it was requested; a refusal is not_allowed; anything else is an error', async () => {
    const code = (await client().createCharge(CHARGE)).providerRef;
    fake.calls.length = 0;
    expect(await client().refund(code)).toBe('requested');
    const c = fake.calls[0]!;
    expect(c).toMatchObject({ method: 'POST', path: `/api/v1/payment/refund/${code}` });
    expect(c.body).toBeNull();
    fake.mode.refund = '409';
    expect(await client().refund(code)).toBe('not_allowed');
    fake.mode.refund = '500';
    expect((await failure(client().refund(code))).kind).toBe('unavailable');
    fake.mode.refund = '404';
    expect((await failure(client().refund(code))).kind).toBe('rejected');
    expect((await failure(client().refund('../x'))).detail).toBe('pix:bad_ref');
  });
});

describe('checking credentials', () => {
  it('asks about a payment that cannot exist (404 = accepted, 401 = refused), and never creates anything', async () => {
    fake.calls.length = 0;
    const before = fake.payments.size;
    expect(await checkPixCredentials(CREDS, { baseUrl: fake.url })).toBe('valid');
    expect(await checkPixCredentials({ authorization: 'nope-nope-nope', storeCode: CREDS.storeCode }, { baseUrl: fake.url })).toBe(
      'invalid',
    );
    fake.mode.check = '500';
    expect(await checkPixCredentials(CREDS, { baseUrl: fake.url })).toBe('unreachable');
    fake.mode.check = '200';
    expect(await checkPixCredentials(CREDS, { baseUrl: fake.url })).toBe('unreachable');
    expect(await checkPixCredentials(CREDS, { baseUrl: 'http://127.0.0.1:1' })).toBe('unreachable');
    expect(fake.calls.every((c) => c.method === 'GET')).toBe(true);
    expect(fake.payments.size).toBe(before);
  });
});

describe('the gateway object', () => {
  it('is the live gateway "pix" and delegates', async () => {
    const g = new PixPartnerGateway(CREDS, { baseUrl: fake.url });
    expect(g.name).toBe('pix');
    const r = await g.createCharge(CHARGE);
    expect(await g.lookup(r.providerRef)).toEqual({ state: 'awaiting' });
    expect(await g.refund(r.providerRef)).toBe('requested');
  });
});
