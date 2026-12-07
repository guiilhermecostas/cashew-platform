import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';

/** A fake of the Pix payment partner: a real HTTP server on a random local port, programmable per test. No test ever touches the network. */
export interface FakePixPayment {
  code: string;
  amount: number;
  /** The partner's own words: pending | approved | refunded_requested | refunded | in_dispute | expired | something-new … */
  status: string;
  body: Record<string, unknown>;
  headers: Record<string, string | string[] | undefined>;
}
export interface FakePixPartner {
  url: string;
  payments: Map<string, FakePixPayment>;
  calls: Array<{ method: string; path: string; headers: Record<string, string | string[] | undefined>; body: unknown }>;
  /** The credentials the fake accepts (anything else gets 401). */
  accepts: { authorization: string; storeCode: string };
  /** Behaviour overrides for the NEXT calls. */
  mode: {
    create?:
      | 'ok'
      | '400'
      | '401'
      | '403'
      | '405'
      | '422'
      | '422-fields'
      | '422-optional'
      | '422-mixed'
      | '422-needs-phone'
      | '422-needs-both'
      | '429'
      | '500'
      | 'timeout'
      | 'bad-json'
      | 'bad-shape'
      | 'huge'
      | 'redirect'
      | 'wrong-amount'
      | 'not-pending'
      | 'bad-qr'
      | 'iso-time'
      | 'bad-code';
    lookup?: '200' | '500' | 'wrong-id' | 'bad-json' | 'float-amount' | 'timeout' | 'wrapped' | 'wrapped-odd';
    refund?: 'ok' | '409' | '404' | '500';
    /** What a lookup of a payment that cannot exist answers (the credential check). */
    check?: '404' | '500' | '200';
  };
  close(): Promise<void>;
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

export async function startFakePixPartner(
  accepts = { authorization: 'auth-token-123456', storeCode: 'store-code-654321' },
): Promise<FakePixPartner> {
  const f: FakePixPartner = {
    url: '',
    payments: new Map(),
    calls: [],
    accepts,
    mode: {},
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
  const server: Server = createServer(async (req, res) => {
    const raw = await readBody(req);
    let body: unknown = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = raw;
    }
    const path = (req.url ?? '').split('?')[0]!;
    f.calls.push({ method: req.method ?? '', path, headers: req.headers, body });
    const json = (status: number, obj: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.headers['authorization'] !== f.accepts.authorization || req.headers['store-code'] !== f.accepts.storeCode)
      return json(401, { message: 'Unauthenticated: secret detail sk_live_LEAK' });

    if (req.method === 'POST' && path === '/api/v1/payment') {
      const m = f.mode.create ?? 'ok';
      if (m === 'timeout') return; // never answers
      if (m === '400')
        return json(400, { payment_status: 'refused', message: 'secret detail: do not forward sk_live_LEAK maria@example.com' });
      if (m === '401') return json(401, { message: 'bad credentials' });
      if (m === '403') return json(403, { message: 'forbidden' });
      if (m === '405') return json(405, { message: 'blocked' });
      if (m === '422') return json(422, { message: 'validation: customer.document invalid 52998224725' });
      if (m === '422-fields')
        return json(422, {
          message: 'The given data was invalid. LEAK maria@example.com',
          errors: { 'customer.document': ['The document 52998224725 is invalid LEAK'], 'items.0.name': ['LEAK'] },
        });
      if (m === '422-optional') {
        // refuses the optional extras (a format it does not read); accepts the charge without them
        const customer = (body as { customer?: Record<string, unknown> } | null)?.customer ?? {};
        if ('phone' in customer || 'ip' in customer)
          return json(422, { message: 'invalid LEAK', errors: { 'customer.phone': ['LEAK'], 'customer.ip': ['LEAK'] } });
      }
      if (m === '422-needs-phone') {
        // a phone is required: without one it refuses (and names it), with any it accepts the charge
        const customer = (body as { customer?: Record<string, unknown> } | null)?.customer ?? {};
        if (!('phone' in customer)) return json(422, { message: 'invalid LEAK', errors: { 'customer.phone': ['LEAK'] } });
      }
      if (m === '422-needs-both') {
        // a phone AND an address are required: it names whichever is missing
        const customer = (body as { customer?: Record<string, unknown> } | null)?.customer ?? {};
        const missing = ['phone', 'ip'].filter((k) => !(k in customer)).map((k) => `customer.${k}`);
        if (missing.length > 0)
          return json(422, { message: 'invalid LEAK', errors: Object.fromEntries(missing.map((k) => [k, ['LEAK']])) });
      }
      if (m === '422-mixed') {
        // refuses the amount AND the optional extras; without the extras it still refuses the amount
        const customer = (body as { customer?: Record<string, unknown> } | null)?.customer ?? {};
        const extras = 'phone' in customer || 'ip' in customer;
        return json(422, {
          errors: extras ? { payment_amount: ['LEAK'], 'customer.phone': ['LEAK'], 'customer.ip': ['LEAK'] } : { payment_amount: ['LEAK'] },
        });
      }
      if (m === '429') return json(429, { message: 'slow down' });
      if (m === '500') return json(500, { message: 'boom' });
      if (m === 'bad-json') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end('{not json');
      }
      if (m === 'bad-shape') return json(200, { hello: 'world' });
      if (m === 'huge') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end('{"payment_code":"x","pad":"' + 'a'.repeat(600 * 1024) + '"}');
      }
      if (m === 'redirect') {
        res.writeHead(302, { location: 'https://evil.example/steal' });
        return res.end();
      }
      const b = body as { payment_amount: number };
      const code = m === 'bad-code' ? '../../etc/passwd' : `pay${randomBytes(6).toString('hex')}`;
      f.payments.set(code, {
        code,
        amount: b.payment_amount,
        status: 'pending',
        body: b as unknown as Record<string, unknown>,
        headers: req.headers,
      });
      return json(200, {
        payment_code: code,
        external_code: (b as unknown as { external_code: string }).external_code,
        payment_method: 'pix',
        payment_status: m === 'not-pending' ? 'approved' : 'pending',
        payment_amount: m === 'wrong-amount' ? b.payment_amount + 1 : b.payment_amount,
        expires_at: m === 'iso-time' ? '2026-06-13T14:02:01Z' : '2026-06-13 14:02:01',
        pix: {
          pix_qrcode_text: '00020101021226840014br.gov.bcb.pix2562example.test/pix/abc5204000053039865802BR5909CASHEW6009SAO PAULO6304ABCD',
          pix_qrcode_image: m === 'bad-qr' ? 'javascript:alert(1)' : PNG_1PX,
          pix_expires_at: m === 'iso-time' ? '2026-06-13T14:02:01Z' : '2026-06-13 14:02:01',
        },
      });
    }
    const refund = /^\/api\/v1\/payment\/refund\/([^/]+)$/.exec(path);
    if (req.method === 'POST' && refund) {
      const m = f.mode.refund ?? 'ok';
      if (m === '409') return json(409, { message: 'Cancelamento não permitido' });
      if (m === '404' || !f.payments.has(refund[1]!)) return json(404, { message: 'Pagamento não encontrado' });
      if (m === '500') return json(500, { message: 'boom' });
      f.payments.get(refund[1]!)!.status = 'refunded_requested';
      return json(200, { message: 'Cancelamento solicitado' });
    }
    const look = /^\/api\/v1\/payment\/([^/]+)$/.exec(path);
    if (req.method === 'GET' && look) {
      if (look[1]!.startsWith('check-')) {
        const c = f.mode.check ?? '404';
        return c === '404'
          ? json(404, { message: 'Pagamento não encontrado' })
          : c === '500'
            ? json(500, {})
            : json(200, { payment_code: look[1] });
      }
      const m = f.mode.lookup ?? '200';
      if (m === 'timeout') return;
      if (m === '500') return json(500, { message: 'boom' });
      if (m === 'bad-json') {
        res.writeHead(200);
        return res.end('nope');
      }
      const p = f.payments.get(look[1]!);
      if (!p) return json(404, { message: 'Pagamento não encontrado' });
      const answer = {
        payment_code: m === 'wrong-id' ? 'someone-else' : p.code,
        payment_method: 'pix',
        payment_status: p.status,
        payment_amount: m === 'float-amount' ? p.amount + 0.5 : p.amount,
      };
      if (m === 'wrapped') return json(200, { data: answer }); // what the real partner does
      if (m === 'wrapped-odd') return json(200, { data: { state: p.status, total: p.amount } }); // a shape nobody expected
      return json(200, answer);
    }
    json(404, { message: 'no route' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  f.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return f;
}
