// @vitest-environment node
/**
 * Runs the server of EACH example checkout (card, card with Apple Pay and Google Pay, MB WAY) as a child process against a small fake Cash.ew API.
 * The projects are the composed files the tab shows and the zip packs, written to a temporary folder: what is tested is what the merchant downloads.
 * (server.test.ts runs the card project through the full battery: start-up, webhooks, hygiene. Here: what is different between the projects.)
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MbwayCustomerSchema, mbwayVat, normalizeNif, normalizePtMobile } from '@cashew/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projectFiles } from './project';
import { VARIANT_IDS, type VariantId } from './variants';

const KEY = `sk_test_${randomBytes(32).toString('base64url')}`;
const OUTPUT: string[] = [];

// ── a small fake Cash.ew API ─────────────────────────────────────────────────────────────────────────────────────────
interface Call {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown> | null;
}
class FakeCashew {
  calls: Call[] = [];
  /** What GET /v1/payment-sessions/:id says about the payment method of a paid session (an MB WAY session says "mbway"). */
  paidWith: 'card' | 'mbway' = 'card';
  failCreate: 400 | 503 | null = null;
  private sessions = new Map<string, { amount: number; currency: string }>();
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
        const send = (status: number, body: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        if (call.method === 'POST' && call.url === '/v1/payment-sessions') {
          if (this.failCreate === 400)
            return send(400, { error: { code: 'validation_error', message: 'x', fields: { 'customer.phone': 'Bad phone' } } });
          if (this.failCreate === 503) return send(503, { error: { code: 'processor_unavailable', message: 'MB WAY is unavailable' } });
          const body = call.body as { amount: number; currency: string };
          const id = `cashew_id_${randomBytes(11).toString('hex').slice(0, 15)}`;
          this.sessions.set(id, { amount: body.amount, currency: body.currency.toUpperCase() });
          return send(201, {
            id,
            object: 'payment_session',
            amount: body.amount,
            currency: body.currency.toUpperCase(),
            status: 'open',
            checkoutUrl: `${this.url}/pay/${id}`,
          });
        }
        const one = /^\/v1\/payment-sessions\/((?:cashew_id_|pay_)[A-Za-z0-9_-]+)$/.exec(call.url);
        const session = one ? this.sessions.get(one[1]!) : undefined;
        if (call.method === 'GET' && one && session) {
          return send(200, { id: one[1], object: 'payment_session', ...session, status: 'succeeded', paymentMethod: this.paidWith });
        }
        return send(404, { error: { code: 'not_found', message: 'Not found.' } });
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
    this.failCreate = null;
    this.paidWith = 'card';
  }
  get url() {
    return `http://127.0.0.1:${this.port}`;
  }
}

// ── running a project ────────────────────────────────────────────────────────────────────────────────────────────────
interface Shop {
  port: number;
  stop: () => Promise<void>;
}
const folders: string[] = [];

/** Writes the project exactly as the zip would (with `.env.example`, which the server never reads) into a fresh folder. */
function writeProject(variant: VariantId): string {
  const dir = mkdtempSync(join(tmpdir(), `cashew-${variant}-`));
  folders.push(dir);
  for (const f of projectFiles('http://localhost:5173', variant)) {
    const file = join(dir, f.path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, f.content);
  }
  return dir;
}

function spawnServer(dir: string, env: Record<string, string>): { child: ChildProcess; output: () => string } {
  const child = spawn(process.execPath, [join(dir, 'server.js')], {
    env: { PATH: process.env.PATH ?? '', PORT: '0', CASHEW_TIMEOUT_MS: '400', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  const add = (c: Buffer) => {
    out += c.toString();
    OUTPUT.push(c.toString());
  };
  child.stdout?.on('data', add);
  child.stderr?.on('data', add);
  return { child, output: () => out };
}

async function startShop(dir: string, env: Record<string, string> = {}): Promise<Shop & { output: () => string }> {
  const { child, output } = spawnServer(dir, { CASHEW_SECRET_KEY: KEY, CASHEW_BASE_URL: upstream.url, ...env });
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${output()}`)), 10_000);
    child.stdout?.on('data', () => {
      const m = /Listening on http:\/\/localhost:(\d+)/.exec(output());
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    child.on('exit', () => reject(new Error(`server exited early:\n${output()}`)));
  });
  return {
    port,
    output,
    stop: () =>
      new Promise((resolve) => {
        child.on('exit', () => resolve());
        child.kill('SIGTERM');
      }),
  };
}

async function refuses(dir: string, env: Record<string, string>): Promise<{ code: number | null; output: string }> {
  const { child, output } = spawnServer(dir, { CASHEW_SECRET_KEY: KEY, CASHEW_BASE_URL: upstream.url, ...env });
  const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));
  return { code, output: output() };
}

interface Reply {
  status: number;
  text: string;
  json: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any -- test helper: shapes are asserted by the tests
}
function call(shop: Shop, method: string, path: string, body?: unknown): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string | number> =
      payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) };
    const req = request({ host: '127.0.0.1', port: shop.port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode ?? 0, text, json: () => JSON.parse(text) });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

const upstream = new FakeCashew();
const dirs = {} as Record<VariantId, string>;
const shops = {} as Record<VariantId, Shop & { output: () => string }>;

beforeAll(async () => {
  await upstream.start();
  for (const v of VARIANT_IDS) {
    dirs[v] = writeProject(v);
    shops[v] = await startShop(dirs[v]);
  }
}, 30_000);
afterAll(async () => {
  for (const v of VARIANT_IDS) await shops[v]?.stop();
  await upstream.stop();
  for (const d of folders) rmSync(d, { recursive: true, force: true });
  expect(OUTPUT.join(''), 'the secret key must never be logged').not.toContain(KEY);
});

const checkout = (v: VariantId, body: unknown, s: Shop = shops[v]) => call(s, 'POST', '/api/checkout', body);
const lastCreate = () => upstream.calls.filter((c) => c.method === 'POST').at(-1)!;

describe.each(['card', 'wallets'] as const)('the %s project', (variant) => {
  it('creates the same card payment session: no paymentMethod, no customer, price from the server', async () => {
    upstream.reset();
    const r = await checkout(variant, { productId: 'tee', quantity: 2, amount: 1, paymentMethod: 'mbway', customer: { name: 'X' } });
    expect(r.status).toBe(201);
    expect(Object.keys(r.json()).sort()).toEqual(['checkoutUrl', 'orderId']);
    const sent = lastCreate();
    expect(sent.url).toBe('/v1/payment-sessions');
    expect(sent.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(sent.headers['idempotency-key']).toBe(`order-${r.json().orderId}`);
    expect(sent.body).toEqual({
      amount: 5000,
      currency: 'usd',
      description: 'Cash.ew T-shirt x 2',
      metadata: { order_id: r.json().orderId, product_id: 'tee' },
      returnUrl: expect.stringMatching(/^http:\/\/localhost:\d+\/complete\.html\?order=ord_[a-f0-9]{32}$/),
    });
    for (const field of ['paymentMethod', 'paymentMethods', 'customer']) expect(sent.body, field).not.toHaveProperty(field);
  });

  it('refuses a bad product or quantity before calling Cash.ew', async () => {
    upstream.reset();
    expect((await checkout(variant, { productId: 'nope', quantity: 1 })).status).toBe(400);
    expect((await checkout(variant, { productId: 'tee', quantity: 0 })).status).toBe(400);
    expect(upstream.calls).toHaveLength(0);
  });
});

describe('the wallets project is the card project with other copy', () => {
  it('has the same server and the same browser code; only package, README and page copy differ', () => {
    const card = Object.fromEntries(projectFiles('http://localhost:5173', 'card').map((f) => [f.path, f.content]));
    const wallets = Object.fromEntries(projectFiles('http://localhost:5173', 'wallets').map((f) => [f.path, f.content]));
    for (const same of ['server.js', '.env.example', 'public/app.js', 'public/complete.html', 'public/complete.js', 'public/style.css'])
      expect(wallets[same], same).toBe(card[same]);
    for (const other of ['package.json', 'README.md', 'public/index.html']) expect(wallets[other], other).not.toBe(card[other]);
  });
});

describe('the MB WAY project', () => {
  const customer = { name: '  Ana Teste ', phone: '910 000 001', taxId: 'PT 123 456 789' };

  it('has a EUR catalogue and asks the page for the customer details', async () => {
    const r = await call(shops.mbway, 'GET', '/api/products');
    expect(r.status).toBe(200);
    expect(r.json().askForCustomer).toBe(true);
    expect(r.json().products.map((p: { currency: string }) => p.currency)).toEqual(['eur', 'eur', 'eur']);
    expect(r.text).not.toContain(KEY);
  });

  it('sends paymentMethod mbway with the cleaned customer, EUR and the amount in cents decided by the server', async () => {
    upstream.reset();
    const r = await checkout('mbway', { productId: 'mug', quantity: 2, amount: 1, currency: 'usd', customer });
    expect(r.status).toBe(201);
    expect(Object.keys(r.json()).sort()).toEqual(['checkoutUrl', 'orderId']);
    const sent = lastCreate();
    expect(sent.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(sent.headers['idempotency-key']).toBe(`order-${r.json().orderId}`);
    expect(sent.body).toEqual({
      amount: 2400,
      currency: 'eur',
      description: 'Orange mug x 2',
      metadata: { order_id: r.json().orderId, product_id: 'mug' },
      returnUrl: expect.stringMatching(/\/complete\.html\?order=ord_[a-f0-9]{32}$/),
      paymentMethod: 'mbway',
      customer: { name: 'Ana Teste', phone: '+351910000001', taxId: '123456789' },
    });
    expect(sent.body).not.toHaveProperty('paymentMethods');
  });

  it('refuses wrong details with a message per field and never calls Cash.ew', async () => {
    upstream.reset();
    const bad = [
      { customer: undefined },
      { customer: {} },
      { customer: { name: 'A', phone: '123', taxId: '123456780' } },
      { customer: { ...customer, phone: '+351 810 000 001' } }, // not a mobile number
      { customer: { ...customer, taxId: '123456780' } }, // wrong check digit
      { customer: { ...customer, name: 'Ana\u0007' } }, // control character
      { customer: { name: 5, phone: 5, taxId: 5 } },
    ];
    for (const extra of bad) {
      const r = await checkout('mbway', { productId: 'tee', quantity: 1, ...extra });
      expect(r.status, JSON.stringify(extra)).toBe(400);
      expect(r.json().error.code).toBe('validation_error');
      expect(Object.keys(r.json().error.fields).length).toBeGreaterThan(0);
    }
    expect((await checkout('mbway', { productId: 'tee', quantity: 1, customer: { ...customer, taxId: '1' } })).json().error.fields).toEqual(
      {
        taxId: 'Enter a valid Portuguese NIF (9 digits).',
      },
    );
    expect(upstream.calls).toHaveLength(0);
  });

  it('does not keep or log the customer details, and does not echo them', async () => {
    upstream.reset();
    const r = await checkout('mbway', {
      productId: 'tee',
      quantity: 1,
      customer: { name: 'Zelda Secretname', phone: '+351 912 345 678', taxId: '123456789' },
    });
    expect(r.status).toBe(201);
    for (const piece of ['Zelda', '912345678', '123456789']) {
      expect(r.text).not.toContain(piece);
      expect(shops.mbway.output()).not.toContain(piece);
    }
  });

  it('turns upstream problems into safe messages (no field of Cash.ew leaks as a customer detail error)', async () => {
    upstream.reset();
    upstream.failCreate = 503;
    const down = await checkout('mbway', { productId: 'tee', quantity: 1, customer });
    expect(down.status).toBe(502);
    expect(down.json().error.code).toBe('upstream_unavailable');
    expect(down.text).not.toContain('MB WAY is unavailable');
    upstream.failCreate = 400;
    const refused = await checkout('mbway', { productId: 'tee', quantity: 1, customer });
    expect(refused.status).toBe(422);
    expect(refused.json().error.message).toBe('Cash.ew did not accept this order.');
  });

  it('does not offer a refund for an MB WAY payment (the API cannot refund it), but does for a card payment', async () => {
    upstream.reset();
    const orderId = (await checkout('mbway', { productId: 'tee', quantity: 1, customer })).json().orderId;
    upstream.paidWith = 'mbway';
    const mbway = await call(shops.mbway, 'GET', `/api/orders/${orderId}`);
    expect(mbway.json()).toMatchObject({ status: 'succeeded', currency: 'EUR', refundable: false });
    upstream.paidWith = 'card';
    expect((await call(shops.mbway, 'GET', `/api/orders/${orderId}`)).json().refundable).toBe(true);
  });

  describe('PAYMENT_METHODS=card,mbway (the customer chooses on the Cash.ew checkout)', () => {
    let choice: Shop & { output: () => string };
    beforeAll(async () => {
      choice = await startShop(dirs.mbway, { PAYMENT_METHODS: 'card, mbway' });
    }, 15_000);
    afterAll(() => choice.stop());

    it('asks the page for no details and offers both methods without a customer', async () => {
      expect((await call(choice, 'GET', '/api/products')).json().askForCustomer).toBe(false);
      upstream.reset();
      const r = await checkout('mbway', { productId: 'stickers', quantity: 3, customer }, choice);
      expect(r.status).toBe(201);
      expect(lastCreate().body).toMatchObject({ amount: 1497, currency: 'eur', paymentMethods: ['card', 'mbway'] });
      expect(lastCreate().body).not.toHaveProperty('paymentMethod');
      expect(lastCreate().body).not.toHaveProperty('customer'); // whatever the browser sends is not forwarded
    });
  });

  it('refuses to start with an unknown PAYMENT_METHODS, and starts with an empty one (the default)', async () => {
    const bad = await refuses(dirs.mbway, { PAYMENT_METHODS: 'card' });
    expect(bad.code).toBe(1);
    expect(bad.output).toContain('PAYMENT_METHODS must be "mbway" or "card,mbway"');
    expect(bad.output).not.toContain(KEY);
    const empty = await startShop(dirs.mbway, { PAYMENT_METHODS: '' });
    expect((await call(empty, 'GET', '/api/products')).json().askForCustomer).toBe(true);
    await empty.stop();
  }, 15_000);

  it('serves the rules file to the page and keeps the page scripts free of secrets', async () => {
    const r = await call(shops.mbway, 'GET', '/mbway.js');
    expect(r.status).toBe(200);
    expect(r.text).toContain('export function checkCustomer');
    for (const file of ['/app.js', '/mbway.js', '/index.html'])
      expect((await call(shops.mbway, 'GET', file)).text, file).not.toContain(KEY);
  });
});

describe('public/mbway.js follows the rules of the Cash.ew API', () => {
  type Rules = {
    normalizePtMobile: (s: string) => string | null;
    normalizeNif: (s: string) => string | null;
    mbwayVat: (n: number) => { vat: number; total: number };
    checkCustomer: (c: unknown) => { ok: boolean };
  };
  let rules: Rules;
  beforeAll(async () => {
    const file = './variants/mbway/public/mbway.js'; // the file the project ships (the composed project holds exactly these bytes)
    rules = (await import(/* @vite-ignore */ file)) as Rules;
  });

  it('agrees with the shared rules on phone numbers, NIFs, VAT and the whole customer', () => {
    const phones = [
      '910000001',
      '+351 912 345 678',
      '00351 96 123 4567',
      '(93) 123-4567',
      '810000001',
      '91000000',
      '+34 912 345 678',
      'abc',
      ' 926 543 210 ',
    ];
    for (const p of phones) expect(rules.normalizePtMobile(p), p).toBe(normalizePtMobile(p));
    const nifs = [
      '123456789',
      'PT123456789',
      '123 456 789',
      '123456780',
      '12345678',
      '000000000',
      '501964843',
      '999999990',
      '45xxxxxxx',
      '',
    ];
    for (const n of nifs) expect(rules.normalizeNif(n), n).toBe(normalizeNif(n));
    for (const amount of [1, 49, 50, 499, 1200, 2500, 4999, 99999999])
      expect(rules.mbwayVat(amount), String(amount)).toEqual(mbwayVat(amount));
    const customers = [
      { name: 'Ana Teste', phone: '910000001', taxId: '123456789' },
      { name: 'A', phone: '910000001', taxId: '123456789' },
      { name: 'Ana', phone: '810000001', taxId: '123456789' },
      { name: 'Ana', phone: '910000001', taxId: '123456780' },
      { name: 'x'.repeat(81), phone: '910000001', taxId: '123456789' },
    ];
    for (const c of customers) expect(rules.checkCustomer(c).ok, JSON.stringify(c)).toBe(MbwayCustomerSchema.safeParse(c).success);
  });
});
