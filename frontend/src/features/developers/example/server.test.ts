// @vitest-environment node
/**
 * Runs the REAL example server (files/server.js) as a child process against a fake Cash.ew API started in this test.
 * Nothing is mocked inside server.js: what is tested is exactly what the merchant downloads.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const FILES = fileURLToPath(new URL('./files/', import.meta.url));
const SERVER_JS = join(FILES, 'server.js');
const fakeKey = (mode: 'test' | 'live' = 'test') => `sk_${mode}_${randomBytes(32).toString('base64url')}`;
const KEY = fakeKey();
const LEAK = 'UPSTREAM_INTERNAL_DETAIL_do_not_leak';

// ── a fake Cash.ew API ───────────────────────────────────────────────────────────────────────────────────────────────
type Behaviour = 'ok' | '401' | '400' | '403' | '404' | '409' | '429' | '500' | 'hang' | 'garbage' | 'bad-url' | 'js-url' | 'wrong-id';
interface Call {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown> | null;
}

class FakeCashew {
  calls: Call[] = [];
  sessions = new Map<string, { amount: number; currency: string; status: string }>();
  behave: Record<'create' | 'retrieve' | 'refund', Behaviour> = { create: 'ok', retrieve: 'ok', refund: 'ok' };
  server: Server;
  port = 0;

  constructor() {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const call: Call = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: text ? JSON.parse(text) : null };
        this.calls.push(call);
        this.answer(call, res);
      });
    });
  }

  async start() {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as { port: number }).port;
  }
  stop() {
    this.server.closeAllConnections();
    return new Promise((resolve) => this.server.close(resolve));
  }
  reset() {
    this.calls = [];
    this.behave = { create: 'ok', retrieve: 'ok', refund: 'ok' };
  }
  get url() {
    return `http://127.0.0.1:${this.port}`;
  }

  private json(res: import('node:http').ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  }
  private fail(res: import('node:http').ServerResponse, b: Behaviour) {
    const err = (status: number, code: string, extra: object = {}, headers: Record<string, string> = {}) =>
      this.json(res, status, { error: { code, message: `${LEAK} ${code}`, requestId: 'req_abc123', ...extra } }, headers);
    if (b === '401') return err(401, 'invalid_api_key');
    if (b === '400') return err(400, 'validation_error', { fields: { amount: 'Minimum amount is 50 (0.50)', 'bad key!': 'ignored' } });
    if (b === '403') return err(403, 'kyc_required');
    if (b === '404') return err(404, 'not_found');
    if (b === '409') return err(409, 'payment_not_refundable');
    if (b === '429') return err(429, 'rate_limited', {}, { 'retry-after': '7' });
    if (b === '500') return err(500, 'internal_error');
    if (b === 'garbage') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(`<html>${LEAK}</html>`);
    }
    // 'hang': never answer (the shop must time out)
    return undefined;
  }

  private answer(call: Call, res: import('node:http').ServerResponse) {
    const bearer = call.headers.authorization === `Bearer ${KEY}` || /^Bearer sk_(test|live)_/.test(call.headers.authorization ?? '');
    if (!bearer) return this.json(res, 401, { error: { code: 'invalid_api_key', message: 'Invalid API key.' } });
    const refund = /^\/v1\/payment-sessions\/((?:cashew_id_|pay_)[A-Za-z0-9_-]+)\/refunds$/.exec(call.url);
    const one = /^\/v1\/payment-sessions\/((?:cashew_id_|pay_)[A-Za-z0-9_-]+)$/.exec(call.url);

    if (call.method === 'POST' && call.url === '/v1/payment-sessions') {
      const b = this.behave.create;
      if (b !== 'ok' && b !== 'bad-url' && b !== 'js-url' && b !== 'wrong-id') return this.fail(res, b);
      const body = call.body as { amount: number; currency: string };
      const id = b === 'wrong-id' ? 'nope' : `cashew_id_${randomBytes(11).toString('hex').slice(0, 15)}`;
      this.sessions.set(id, { amount: body.amount, currency: body.currency.toUpperCase(), status: 'open' });
      const checkoutUrl =
        b === 'js-url' ? 'javascript:alert(1)' : b === 'bad-url' ? `http://evil.example/pay/${id}` : `${this.url}/pay/${id}`;
      return this.json(res, 201, {
        id,
        object: 'payment_session',
        mode: 'test',
        amount: body.amount,
        currency: body.currency.toUpperCase(),
        status: 'open',
        checkoutUrl,
      });
    }
    if (call.method === 'GET' && one) {
      const b = this.behave.retrieve;
      if (b !== 'ok') return this.fail(res, b);
      const s = this.sessions.get(one[1]!);
      if (!s) return this.json(res, 404, { error: { code: 'not_found', message: 'Not found.' } });
      return this.json(res, 200, { id: one[1], object: 'payment_session', mode: 'test', ...s });
    }
    if (call.method === 'POST' && refund) {
      const b = this.behave.refund;
      if (b !== 'ok') return this.fail(res, b);
      const s = this.sessions.get(refund[1]!);
      if (!s || s.status !== 'succeeded') return this.json(res, 409, { error: { code: 'payment_not_refundable', message: 'No.' } });
      s.status = 'refunded';
      return this.json(res, 201, { id: 'ref_x', paymentId: refund[1], amount: s.amount, currency: s.currency, status: 'succeeded' });
    }
    return this.json(res, 404, { error: { code: 'not_found', message: 'Not found.' } });
  }
}

// ── running the shop ─────────────────────────────────────────────────────────────────────────────────────────────────
interface Shop {
  port: number;
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}
const allOutput: string[] = [];
const baseEnv = (extra: Record<string, string>): Record<string, string> => ({
  PATH: process.env.PATH ?? '',
  PORT: '0',
  CASHEW_TIMEOUT_MS: '400',
  ...extra,
});

function run(env: Record<string, string>, file = SERVER_JS): { child: ChildProcess; output: () => string } {
  const child = spawn(process.execPath, [file], { env: baseEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const add = (c: Buffer) => {
    out += c.toString();
    allOutput.push(c.toString());
  };
  child.stdout?.on('data', add);
  child.stderr?.on('data', add);
  return { child, output: () => out };
}

async function startShop(env: Record<string, string>, file = SERVER_JS): Promise<Shop> {
  const { child, output } = run(env, file);
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${output()}`)), 10_000);
    const check = () => {
      const m = /Listening on http:\/\/localhost:(\d+)/.exec(output());
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    };
    child.stdout?.on('data', check);
    child.on('exit', () => reject(new Error(`server exited early:\n${output()}`)));
  });
  return {
    port,
    origin: `http://127.0.0.1:${port}`,
    output,
    stop: () =>
      new Promise((resolve) => {
        child.on('exit', () => resolve());
        child.kill('SIGTERM');
      }),
  };
}

async function refuses(env: Record<string, string>): Promise<{ code: number | null; output: string }> {
  const { child, output } = run(env);
  const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));
  return { code, output: output() };
}

/** Raw HTTP so that paths are sent exactly as written (fetch would normalise "/%2e%2e/"). */
interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  json: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any -- test helper: shapes are asserted by the tests
}
function call(
  shop: Shop,
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: string | Buffer; chunked?: boolean } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string | number> = { ...opts.headers };
    if (opts.body !== undefined && !opts.chunked) headers['content-length'] = Buffer.byteLength(opts.body);
    const req = request({ host: '127.0.0.1', port: shop.port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json: () => JSON.parse(text) });
      });
    });
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}
const JSON_HEADERS = { 'content-type': 'application/json' };
const post = (shop: Shop, path: string, body: unknown, headers: Record<string, string> = {}) =>
  call(shop, 'POST', path, { headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify(body) });

// ── tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const upstream = new FakeCashew();
let shop: Shop;

beforeAll(async () => {
  await upstream.start();
  shop = await startShop({ CASHEW_SECRET_KEY: KEY, CASHEW_BASE_URL: upstream.url });
}, 20_000);
afterAll(async () => {
  await shop.stop();
  await upstream.stop();
  expect(allOutput.join(''), 'the secret key must never be logged').not.toContain(KEY);
});

describe('startup', () => {
  it('refuses to start without a key, with a placeholder, or with a key of the wrong shape', async () => {
    const none = await refuses({});
    expect(none.code).toBe(1);
    expect(none.output).toContain('CASHEW_SECRET_KEY is not set');

    const placeholder = await refuses({ CASHEW_SECRET_KEY: 'sk_test_REPLACE_ME' });
    expect(placeholder.code).toBe(1);
    expect(placeholder.output).toContain('placeholder');

    for (const bad of [
      'pk_test_abcdefghijklmnopqrstuvwx',
      'test_abcdefghijklmnopqrstuvwx',
      'sk_prod_abcdefghijklmnopqrstuvwx',
      'sk_test_short',
    ]) {
      const r = await refuses({ CASHEW_SECRET_KEY: bad });
      expect(r.code, bad).toBe(1);
      expect(r.output, bad).toContain('sk_test_');
      expect(r.output, bad).not.toContain(bad);
    }
  });

  it('refuses a bad base URL or PORT, and a live key over plain http to a remote host', async () => {
    expect((await refuses({ CASHEW_SECRET_KEY: KEY, CASHEW_BASE_URL: 'not a url' })).output).toContain('CASHEW_BASE_URL');
    expect((await refuses({ CASHEW_SECRET_KEY: KEY, CASHEW_BASE_URL: 'ftp://example.com' })).code).toBe(1);
    expect((await refuses({ CASHEW_SECRET_KEY: KEY, CASHEW_BASE_URL: 'http://u:p@localhost' })).code).toBe(1);
    expect((await refuses({ CASHEW_SECRET_KEY: KEY, PORT: '99999' })).output).toContain('PORT');
    const live = await refuses({ CASHEW_SECRET_KEY: fakeKey('live'), CASHEW_BASE_URL: 'http://api.example.com' });
    expect(live.code).toBe(1);
    expect(live.output).toContain('LIVE key over plain http');
  });

  it('reads a local .env file (real environment variables win) and warns loudly about a live key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cashew-example-'));
    try {
      cpSync(join(FILES, 'server.js'), join(dir, 'server.js'));
      cpSync(join(FILES, 'package.json'), join(dir, 'package.json'));
      cpSync(join(FILES, 'public'), join(dir, 'public'), { recursive: true });
      const live = fakeKey('live');
      writeFileSync(
        join(dir, '.env'),
        `# comment\nCASHEW_SECRET_KEY="${live}"\nCASHEW_BASE_URL=${upstream.url} # trailing comment\nPORT=0\n`,
      );
      const fromFile = await startShop({}, join(dir, 'server.js'));
      expect(fromFile.output()).toContain('Mode:      LIVE');
      expect(fromFile.output()).toContain('LIVE KEY IN USE');
      await fromFile.stop();

      const test = await startShop({ CASHEW_SECRET_KEY: KEY }, join(dir, 'server.js'));
      expect(test.output()).toContain('Mode:      TEST'); // the environment beat .env
      await test.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});

describe('catalogue and checkout', () => {
  const order = async (body: unknown, headers: Record<string, string> = {}) => post(shop, '/api/checkout', body, headers);

  it('serves a small hard-coded catalogue', async () => {
    const r = await call(shop, 'GET', '/api/products');
    expect(r.status).toBe(200);
    const { products } = r.json();
    expect(products.map((p: { id: string }) => p.id)).toEqual(['tee', 'mug', 'stickers']);
    expect(r.text).not.toContain(KEY);
  });

  it('computes the amount on the server and ignores whatever the browser sends', async () => {
    upstream.reset();
    const r = await order({
      productId: 'tee',
      quantity: 2,
      amount: 1,
      currency: 'eur',
      returnUrl: 'https://evil.example/x',
      metadata: { a: 'b' },
    });
    expect(r.status).toBe(201);
    const out = r.json();
    expect(Object.keys(out).sort()).toEqual(['checkoutUrl', 'orderId']);
    expect(out.orderId).toMatch(/^ord_[a-f0-9]{32}$/);
    expect(out.checkoutUrl).toMatch(new RegExp(`^${upstream.url}/pay/cashew_id_`));

    expect(upstream.calls).toHaveLength(1);
    const sent = upstream.calls[0]!;
    expect(sent.method).toBe('POST');
    expect(sent.url).toBe('/v1/payment-sessions');
    expect(sent.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(sent.headers['idempotency-key']).toBe(`order-${out.orderId}`);
    expect(sent.headers['idempotency-key']).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(sent.headers['content-type']).toBe('application/json');
    expect(sent.body).toEqual({
      amount: 5000, // 2 x 25.00 from the server catalogue, not 1
      currency: 'usd', // from the catalogue, not "eur"
      description: 'Cash.ew T-shirt x 2',
      metadata: { order_id: out.orderId, product_id: 'tee' },
      returnUrl: `http://localhost:${shop.port}/complete.html?order=${out.orderId}`,
    });
    expect(r.text).not.toContain(KEY);
  });

  it('prices a EUR product in euros', async () => {
    upstream.reset();
    expect((await order({ productId: 'stickers', quantity: 3 })).status).toBe(201);
    expect(upstream.calls[0]!.body).toMatchObject({ amount: 1497, currency: 'eur' });
  });

  it('rejects unknown products and bad quantities before calling Cash.ew', async () => {
    upstream.reset();
    for (const productId of ['nope', '__proto__', 'constructor', 'toString', '', 7, null, ['tee']])
      expect((await order({ productId, quantity: 1 })).status, String(productId)).toBe(400);
    for (const quantity of [0, 11, -1, 'abc', '2', 1.5, null, undefined, true, 1e9, Number.MAX_SAFE_INTEGER])
      expect((await order({ productId: 'tee', quantity })).status, String(quantity)).toBe(400);
    const bad = await order({ productId: 'tee', quantity: 0 });
    expect(bad.json().error).toMatchObject({ code: 'validation_error', fields: { quantity: expect.any(String) } });
    expect(upstream.calls).toHaveLength(0);
  });

  it('accepts only JSON objects: 415 for other content types, 400 for broken JSON, arrays and nulls', async () => {
    upstream.reset();
    expect((await call(shop, 'POST', '/api/checkout', { headers: { 'content-type': 'text/plain' }, body: '{}' })).status).toBe(415);
    expect(
      (
        await call(shop, 'POST', '/api/checkout', {
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: 'productId=tee&quantity=1',
        })
      ).status,
    ).toBe(415);
    expect((await call(shop, 'POST', '/api/checkout', { headers: JSON_HEADERS, body: '{nope' })).status).toBe(400);
    expect((await call(shop, 'POST', '/api/checkout', { headers: JSON_HEADERS, body: '' })).status).toBe(400);
    expect((await call(shop, 'POST', '/api/checkout', { headers: JSON_HEADERS, body: '[]' })).status).toBe(400);
    expect((await call(shop, 'POST', '/api/checkout', { headers: JSON_HEADERS, body: 'null' })).status).toBe(400);
    expect(upstream.calls).toHaveLength(0);
  });

  it('caps the request body (413), declared or chunked', async () => {
    const big = JSON.stringify({ productId: 'tee', quantity: 1, pad: 'x'.repeat(100_000) });
    const declared = await call(shop, 'POST', '/api/checkout', { headers: JSON_HEADERS, body: big });
    expect(declared.status).toBe(413);
    expect(declared.json().error.code).toBe('payload_too_large');
    const chunked = await call(shop, 'POST', '/api/checkout', { headers: JSON_HEADERS, body: big, chunked: true });
    expect(chunked.status).toBe(413);
  });

  it('maps Cash.ew errors to safe answers, never leaking the key or upstream details', async () => {
    const cases: Array<[Behaviour, number, string]> = [
      ['401', 502, 'payments_misconfigured'],
      ['400', 422, 'validation_error'],
      ['403', 502, 'payments_unavailable'],
      ['409', 409, 'conflict'],
      ['429', 429, 'rate_limited'],
      ['500', 502, 'upstream_unavailable'],
      ['garbage', 502, 'upstream_unavailable'],
      ['hang', 502, 'upstream_unavailable'],
      ['bad-url', 502, 'upstream_unavailable'],
      ['js-url', 502, 'upstream_unavailable'],
      ['wrong-id', 502, 'upstream_unavailable'],
    ];
    for (const [behaviour, status, code] of cases) {
      upstream.reset();
      upstream.behave.create = behaviour;
      const r = await order({ productId: 'mug', quantity: 1 });
      expect([r.status, r.json().error.code], behaviour).toEqual([status, code]);
      expect(r.text, behaviour).not.toContain(KEY);
      expect(r.text, behaviour).not.toContain(LEAK);
      expect(r.text, behaviour).not.toContain('req_abc123');
    }
  });

  it('honours Retry-After on 429 and passes only sane validation fields on 400', async () => {
    upstream.reset();
    upstream.behave.create = '429';
    const limited = await order({ productId: 'mug', quantity: 1 });
    expect(limited.headers['retry-after']).toBe('7');
    expect(limited.json().error).toMatchObject({ code: 'rate_limited', retryAfter: 7 });

    upstream.behave.create = '400';
    const invalid = await order({ productId: 'mug', quantity: 1 });
    expect(invalid.json().error.fields).toEqual({ amount: 'Minimum amount is 50 (0.50)' }); // the odd key is dropped
  });

  it('answers a friendly 502 when Cash.ew cannot be reached at all', async () => {
    const free = await new Promise<number>((resolve) => {
      const s = createNetServer().listen(0, '127.0.0.1', () => {
        const { port } = s.address() as { port: number };
        s.close(() => resolve(port));
      });
    });
    const lonely = await startShop({ CASHEW_SECRET_KEY: KEY, CASHEW_BASE_URL: `http://127.0.0.1:${free}` });
    try {
      const r = await post(lonely, '/api/checkout', { productId: 'tee', quantity: 1 });
      expect(r.status).toBe(502);
      expect(r.json().error.code).toBe('upstream_unavailable');
      expect(r.text).not.toContain(KEY);
      expect(r.text).not.toMatch(/ECONNREFUSED|127\.0\.0\.1/);
    } finally {
      await lonely.stop();
    }
  });
});

describe('order status (the truth comes from the API)', () => {
  const checkout = async () => {
    upstream.reset();
    const r = await post(shop, '/api/checkout', { productId: 'mug', quantity: 3 });
    const { orderId, checkoutUrl } = r.json();
    const sessionId = checkoutUrl.split('/pay/')[1] as string;
    upstream.calls = [];
    return { orderId: orderId as string, sessionId };
  };

  it('returns the status that Cash.ew reports, whatever the URL says', async () => {
    const { orderId, sessionId } = await checkout();
    // The customer "arrives" with a happy-looking URL, but nothing was paid: still open.
    const open = await call(shop, 'GET', `/api/orders/${orderId}?status=succeeded&redirect_status=succeeded`);
    expect(open.status).toBe(200);
    expect(open.json()).toEqual({ status: 'open', amount: 3600, currency: 'USD', refundable: false });
    expect(open.headers['cache-control']).toBe('no-store');
    expect(upstream.calls[0]).toMatchObject({ method: 'GET', url: `/v1/payment-sessions/${sessionId}` });
    expect(upstream.calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`);

    for (const status of ['succeeded', 'failed', 'expired', 'refunded']) {
      upstream.sessions.get(sessionId)!.status = status;
      const r = await call(shop, 'GET', `/api/orders/${orderId}`);
      expect(r.json(), status).toMatchObject({ status, amount: 3600, currency: 'USD', refundable: status === 'succeeded' });
    }
  });

  it('404 for unknown or malformed order ids (no upstream call)', async () => {
    upstream.reset();
    for (const id of [`ord_${'0'.repeat(32)}`, 'ord_xyz', '..', '%2e%2e', `ord_${'A'.repeat(32)}`, 'x'.repeat(500)])
      expect((await call(shop, 'GET', `/api/orders/${id}`)).status, id).toBe(404);
    expect(upstream.calls).toHaveLength(0);
  });

  it('maps upstream trouble when reading the status', async () => {
    const { orderId } = await checkout();
    for (const [behaviour, status, code] of [
      ['500', 502, 'upstream_unavailable'],
      ['401', 502, 'payments_misconfigured'],
      ['429', 429, 'rate_limited'],
      ['404', 404, 'not_found'],
      ['garbage', 502, 'upstream_unavailable'],
      ['hang', 502, 'upstream_unavailable'],
    ] as Array<[Behaviour, number, string]>) {
      upstream.behave.retrieve = behaviour;
      const r = await call(shop, 'GET', `/api/orders/${orderId}`);
      expect([r.status, r.json().error.code], behaviour).toEqual([status, code]);
      expect(r.text).not.toContain(LEAK);
      expect(r.text).not.toContain(KEY);
    }
  });

  it('refunds a succeeded test payment through the API (test keys only)', async () => {
    const { orderId, sessionId } = await checkout();
    upstream.sessions.get(sessionId)!.status = 'succeeded';
    const r = await post(shop, `/api/orders/${orderId}/refund`, {});
    expect(r.status).toBe(200);
    expect(r.json()).toEqual({ refunded: true });
    expect(upstream.calls.at(-1)).toMatchObject({ method: 'POST', url: `/v1/payment-sessions/${sessionId}/refunds` });
    expect((await call(shop, 'GET', `/api/orders/${orderId}`)).json().status).toBe('refunded');
    // refunding again: Cash.ew says 409
    expect((await post(shop, `/api/orders/${orderId}/refund`, {})).status).toBe(409);
    // plain form posts and cross-site requests are refused
    expect(
      (await call(shop, 'POST', `/api/orders/${orderId}/refund`, { headers: { 'content-type': 'text/plain' }, body: '' })).status,
    ).toBe(415);
    expect((await post(shop, `/api/orders/${orderId}/refund`, {}, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post(shop, `/api/orders/${orderId}/refund`, {}, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post(shop, `/api/orders/${orderId}/refund`, {}, { origin: shop.origin })).status).toBe(409); // same origin passes the guard
  });

  it('does not offer refunds with a live key', async () => {
    const liveKey = fakeKey('live');
    const live = await startShop({ CASHEW_SECRET_KEY: liveKey, CASHEW_BASE_URL: upstream.url });
    try {
      upstream.reset();
      const created = await post(live, '/api/checkout', { productId: 'tee', quantity: 1 });
      const { orderId, checkoutUrl } = created.json();
      upstream.sessions.get(checkoutUrl.split('/pay/')[1])!.status = 'succeeded';
      expect(upstream.calls[0]!.headers.authorization).toBe(`Bearer ${liveKey}`);
      expect((await call(live, 'GET', `/api/orders/${orderId}`)).json().refundable).toBe(false);
      upstream.calls = [];
      const r = await post(live, `/api/orders/${orderId}/refund`, {});
      expect(r.status).toBe(403);
      expect(r.json().error.code).toBe('refund_disabled');
      expect(upstream.calls).toHaveLength(0);
    } finally {
      await live.stop();
    }
    expect(allOutput.join('')).not.toContain(liveKey);
  });
});

describe('webhook receiver (POST /webhooks/cashew)', () => {
  const SECRET = `cwhs_${randomBytes(32).toString('base64url')}`;
  const OLD_SECRET = `cwhs_${randomBytes(32).toString('base64url')}`;
  let hooked: Shop;
  beforeAll(async () => {
    hooked = await startShop({ CASHEW_SECRET_KEY: KEY, CASHEW_BASE_URL: upstream.url, CASHEW_WEBHOOK_SECRET: SECRET });
  }, 20_000);
  afterAll(async () => {
    await hooked.stop();
    expect(allOutput.join(''), 'the webhook secret must never be logged').not.toContain(SECRET);
  });

  const v1 = (secret: string, t: number, body: string) => createHmac('sha256', secret).update(`${t}.`).update(body).digest('hex');
  const now = () => Math.floor(Date.now() / 1000);
  const header = (body: string, t = now(), secrets = [SECRET]) => `t=${t},${secrets.map((x) => `v1=${v1(x, t, body)}`).join(',')}`;
  const eventFor = (type: string, sessionId: string, id = `evt_${randomBytes(12).toString('base64url')}`) =>
    JSON.stringify({
      id,
      object: 'event',
      type,
      apiVersion: '2026-11-01',
      mode: 'test',
      createdAt: new Date().toISOString(),
      data: {
        object: type === 'payment.refunded' ? { object: 'refund', paymentId: sessionId } : { id: sessionId, object: 'payment_session' },
      },
    });
  const hook = (body: string, sig: string | undefined, headers: Record<string, string> = {}, on: Shop = hooked) =>
    call(on, 'POST', '/webhooks/cashew', {
      headers: { 'content-type': 'application/json', ...(sig === undefined ? {} : { 'cash.ew-signature': sig }), ...headers },
      body,
    });
  const newOrder = async () => {
    upstream.reset();
    const r = await post(hooked, '/api/checkout', { productId: 'tee', quantity: 1 });
    const { orderId, checkoutUrl } = r.json();
    upstream.calls = [];
    return { orderId: orderId as string, sessionId: checkoutUrl.split('/pay/')[1] as string };
  };
  const lastEvent = async (orderId: string) => (await call(hooked, 'GET', `/api/orders/${orderId}`)).json().lastEvent;
  const settle = () => new Promise((r) => setTimeout(r, 150));

  it('is off (503) without CASHEW_WEBHOOK_SECRET, and ignores the placeholder from .env.example', async () => {
    const body = eventFor('webhook.test', 'pay_x');
    const off = await hook(body, header(body), {}, shop);
    expect([off.status, off.json().error.code]).toEqual([503, 'webhooks_not_configured']);
    expect(shop.output()).toContain('Webhooks:  off');
    const placeholder = await startShop({
      CASHEW_SECRET_KEY: KEY,
      CASHEW_BASE_URL: upstream.url,
      CASHEW_WEBHOOK_SECRET: 'cwhs_REPLACE_ME',
    });
    expect(placeholder.output()).toContain('still the placeholder');
    expect((await hook(body, header(body, now(), ['cwhs_REPLACE_ME']), {}, placeholder)).status).toBe(503);
    await placeholder.stop();
    const short = await refuses({ CASHEW_SECRET_KEY: KEY, CASHEW_WEBHOOK_SECRET: 'abc' });
    expect(short.code).toBe(1);
    expect(short.output).toContain('CASHEW_WEBHOOK_SECRET looks wrong');
    expect(short.output).not.toContain("'abc'");
  });

  it('accepts a valid signature, updates the order from the event, answers fast and then confirms with the API', async () => {
    const { orderId, sessionId } = await newOrder();
    const body = eventFor('payment.succeeded', sessionId);
    const r = await hook(body, header(body));
    expect([r.status, r.json()]).toEqual([200, { received: true }]);
    expect(await lastEvent(orderId)).toBe('payment.succeeded');
    await settle();
    // an event is a hint: the server asked the API what is true (and with the secret key)
    const refetch = upstream.calls.find((c) => c.method === 'GET' && c.url === `/v1/payment-sessions/${sessionId}`);
    expect(refetch?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(hooked.output()).toContain('Webhook payment.succeeded applied to an order of this shop');
    expect(hooked.output()).toContain('POST /webhooks/cashew -> 200');
    for (const type of ['payment.failed', 'payment.refunded']) {
      const b = eventFor(type, sessionId);
      expect((await hook(b, header(b))).status, type).toBe(200);
      expect(await lastEvent(orderId)).toBe(type);
    }
  });

  it('rejects a tampered body, a wrong secret, a missing, malformed, stale or future signature (400, nothing changes)', async () => {
    const { orderId, sessionId } = await newOrder();
    const body = eventFor('payment.succeeded', sessionId);
    const good = header(body);
    const t = now();
    const cases: [string, string, string | undefined][] = [
      ['tampered body', body.replace('payment.succeeded', 'payment.failed'), good],
      ['re-serialised body', JSON.stringify(JSON.parse(body), null, 2), good],
      ['wrong secret', body, header(body, t, [OLD_SECRET])],
      ['missing header', body, undefined],
      ['empty header', body, ''],
      ['no v1', body, `t=${t}`],
      ['no timestamp', body, `v1=${v1(SECRET, t, body)}`],
      ['short signature', body, `t=${t},v1=abcd`],
      ['non-hex signature', body, `t=${t},v1=${'z'.repeat(64)}`],
      ['junk', body, 'hello'],
      ['stale (6 minutes old)', body, header(body, t - 360)],
      ['from the future', body, header(body, t + 360)],
      ['timestamp moved', body, `t=${t + 1},v1=${v1(SECRET, t, body)}`],
    ];
    for (const [name, sent, sig] of cases) {
      const r = await hook(sent, sig);
      expect([r.status, r.json().error.code], name).toEqual([400, 'invalid_signature']);
      expect(r.text, name).not.toContain(SECRET);
    }
    expect(upstream.calls).toHaveLength(0); // nothing was confirmed with the API either
    expect(await lastEvent(orderId)).toBeUndefined();
    expect(hooked.output()).toContain('Webhook rejected (stale)');
    expect(hooked.output()).toContain('Webhook rejected (mismatch)');
  });

  it('handles each event id once: a replay or a resend is answered 200 but changes nothing', async () => {
    const { orderId, sessionId } = await newOrder();
    const body = eventFor('payment.succeeded', sessionId, 'evt_replayed0000000000001');
    expect((await hook(body, header(body))).json()).toEqual({ received: true });
    await settle();
    const calls = upstream.calls.length;
    // the same event again (a retry): fresh signature, same id
    const again = await hook(body, header(body, now() + 1));
    expect([again.status, again.json()]).toEqual([200, { received: true, duplicate: true }]);
    await settle();
    expect(upstream.calls).toHaveLength(calls); // not processed twice
    expect(await lastEvent(orderId)).toBe('payment.succeeded');
  });

  it('accepts either signature while a secret is being rolled (two v1 values)', async () => {
    const { sessionId } = await newOrder();
    const body = eventFor('payment.succeeded', sessionId);
    const rolled = header(body, now(), [OLD_SECRET, SECRET]); // the previous secret signs first, the current one second
    expect((await hook(body, rolled)).status).toBe(200);
    const only = eventFor('payment.failed', sessionId);
    expect((await hook(only, header(only, now(), [OLD_SECRET]))).status).toBe(400);
  });

  it('ignores events for orders it does not know and test events (200, no API call)', async () => {
    upstream.reset();
    for (const [type, id] of [
      ['payment.succeeded', 'pay_notOurSession00000001'],
      ['webhook.test', 'pay_x'],
      ['payout.paid', 'po_x'],
    ] as const) {
      const body = eventFor(type, id);
      expect((await hook(body, header(body))).status, type).toBe(200);
    }
    await settle();
    expect(upstream.calls).toHaveLength(0);
  });

  it('validates the request: JSON only, POST only, bounded size, a real event', async () => {
    const body = eventFor('webhook.test', 'pay_x');
    const sig = header(body);
    expect((await hook(body, sig, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await call(hooked, 'GET', '/webhooks/cashew')).status).toBe(405);
    expect((await call(hooked, 'GET', '/webhooks/cashew')).headers.allow).toBe('POST');
    const big = JSON.stringify({ pad: 'x'.repeat(140_000) });
    expect((await hook(big, header(big))).status).toBe(413);
    const notEvent = JSON.stringify({ hello: 'world' });
    const r = await hook(notEvent, header(notEvent));
    expect([r.status, r.json().error.code]).toEqual([400, 'invalid_event']);
    const notJson = 'not json';
    expect((await hook(notJson, header(notJson))).json().error.code).toBe('invalid_event');
  });

  it('can be reached through a tunnel host name (the signature authenticates it), while the rest of the shop cannot', async () => {
    const body = eventFor('webhook.test', 'pay_x');
    expect((await hook(body, header(body), { host: 'a1b2.ngrok-free.app' })).status).toBe(200);
    expect((await call(hooked, 'GET', '/api/products', { headers: { host: 'a1b2.ngrok-free.app' } })).status).toBe(403);
  });
});

describe('static files and request hygiene', () => {
  it('serves the shop pages from public/ only', async () => {
    const home = await call(shop, 'GET', '/');
    expect(home.status).toBe(200);
    expect(home.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(home.text).toContain('Orange Shop');
    for (const [path, type] of [
      ['/index.html', 'text/html'],
      ['/complete.html?order=ord_x', 'text/html'],
      ['/app.js', 'text/javascript'],
      ['/complete.js', 'text/javascript'],
      ['/style.css', 'text/css'],
    ] as const) {
      const r = await call(shop, 'GET', path);
      expect([r.status, r.headers['content-type']?.startsWith(type)], path).toEqual([200, true]);
    }
  });

  it('never serves anything outside public/ (path traversal, dotfiles, the server itself)', async () => {
    for (const path of [
      '/..%2f..%2fetc/passwd',
      '/%2e%2e/server.js',
      '/%2e%2e%2fserver.js',
      '/..%5cserver.js',
      '/public/../server.js',
      '/.env',
      '/.env.example',
      '/server.js',
      '/package.json',
      '/README.md',
      '/public/app.js',
      '/%00',
      '/index.html%00.js',
      '/app.js/',
      '/%',
      '//etc/passwd',
      '//evil.example/index.html',
      '/....//....//etc/passwd',
    ]) {
      const r = await call(shop, 'GET', path);
      expect([400, 404], `${path} -> ${r.status}`).toContain(r.status);
      expect(r.text, path).not.toContain('CASHEW_SECRET_KEY');
      expect(r.text, path).not.toContain('root:');
    }
  });

  it('supports only GET and POST: other methods are 405 with an Allow header', async () => {
    for (const method of ['PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD', 'TRACE']) {
      for (const path of ['/', '/api/checkout', '/api/products', '/nothing']) {
        const r = await call(shop, method, path);
        expect([method, path, r.status]).toEqual([method, path, 405]);
        expect(r.headers.allow).toBe('GET, POST');
      }
    }
    expect((await call(shop, 'GET', '/api/checkout')).headers.allow).toBe('POST');
    expect((await post(shop, '/api/products', {})).headers.allow).toBe('GET');
    expect((await call(shop, 'POST', '/index.html', { headers: JSON_HEADERS, body: '{}' })).status).toBe(405);
    expect((await post(shop, `/api/orders/ord_${'a'.repeat(32)}`, {})).status).toBe(405);
  });

  it('sends security headers everywhere and no framework fingerprint', async () => {
    for (const path of ['/', '/app.js', '/api/products', '/missing', '/api/missing']) {
      const r = await call(shop, 'GET', path);
      expect(r.headers['content-security-policy'], path).toContain("default-src 'self'");
      expect(r.headers['content-security-policy'], path).toContain("frame-ancestors 'none'");
      expect(r.headers['content-security-policy'], path).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
      expect(r.headers['x-content-type-options'], path).toBe('nosniff');
      expect(r.headers['referrer-policy'], path).toBe('no-referrer');
      expect(r.headers['x-frame-options'], path).toBe('DENY');
      expect(r.headers['x-powered-by'], path).toBeUndefined();
      expect(r.headers.server, path).toBeUndefined();
    }
  });

  it('answers only to its own host names (DNS rebinding) and to same-origin posts', async () => {
    expect((await call(shop, 'GET', '/api/products', { headers: { host: 'evil.example' } })).status).toBe(403);
    expect((await call(shop, 'GET', '/', { headers: { host: `evil.example:${shop.port}` } })).status).toBe(403);
    expect((await call(shop, 'GET', '/api/products', { headers: { host: `localhost:${shop.port}` } })).status).toBe(200);
    const cross = await post(shop, '/api/checkout', { productId: 'tee', quantity: 1 }, { origin: 'https://evil.example' });
    expect(cross.status).toBe(403);
    expect(cross.json().error.code).toBe('cross_origin_blocked');
    const same = await post(shop, '/api/checkout', { productId: 'tee', quantity: 1 }, { origin: `http://localhost:${shop.port}` });
    expect(same.status).toBe(201);
  });

  it('never logs the secret key or upstream bodies', () => {
    const logs = allOutput.join('');
    expect(logs).not.toContain(KEY);
    expect(logs).not.toContain(LEAK);
    expect(logs).toContain('POST /api/checkout -> 201');
    expect(logs).not.toMatch(/ord_[a-f0-9]{32}/); // ids are not logged either
  });
});
