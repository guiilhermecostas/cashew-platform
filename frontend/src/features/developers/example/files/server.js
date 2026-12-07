/**
 * Cash.ew example shop: the SERVER part (Node.js 18 or newer, no npm dependencies).
 *
 * Why this file exists: creating a payment needs your SECRET key, and a secret key must never reach a browser. So the web page
 * (public/) only talks to this small server, and this server talks to the Cash.ew API.
 *
 *   1. browser  -> this server   POST /api/checkout            { productId, quantity }
 *   2. server   -> Cash.ew       POST /v1/payment-sessions     (with the secret key)
 *   3. server   -> browser       { checkoutUrl, orderId }      (and nothing else)
 *   4. browser  -> Cash.ew       location.assign(checkoutUrl)  (the customer pays on the hosted checkout)
 *   5. browser  -> this server   GET /api/orders/:orderId      (polls; the page never decides if it was paid)
 *   6. server   -> Cash.ew       GET /v1/payment-sessions/:id  (the real status)
 *
 * Webhooks (optional): Cash.ew can also call THIS server when something happens. POST /webhooks/cashew verifies the signature of the
 * request (HMAC-SHA256 over the raw body, constant-time comparison, 5-minute tolerance), ignores events it already handled, updates the
 * order and answers 2xx quickly. Set CASHEW_WEBHOOK_SECRET (the signing secret of your endpoint, Developers > Webhooks) to turn it on.
 *
 * Rules this file follows:
 *   - the amount is computed HERE from the catalogue below, never taken from the browser;
 *   - the payment result is read from the Cash.ew API, never from the URL the customer comes back with;
 *   - the key lives only in the environment (or a local .env file) and is never logged or sent to the browser.
 *
 * Run it:  copy .env.example to .env, put your TEST key in it, then  node server.js
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(ROOT, 'public');

// ---------------------------------------------------------------------------------------------------------------------
// Configuration (environment only)
// ---------------------------------------------------------------------------------------------------------------------

/** Minimal .env loader: KEY=value lines, "#" comments, optional quotes. Real environment variables always win. */
function loadDotEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith('#')) continue;
    let value = m[2];
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.length > 1 && value.endsWith(quote)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

function fail(message) {
  console.error(`\nCash.ew example shop cannot start.\n\n  ${message.replace(/\n/g, '\n  ')}\n`);
  process.exit(1);
}

function readConfig(env) {
  const key = (env.CASHEW_SECRET_KEY || '').trim();
  if (!key) {
    fail(
      'CASHEW_SECRET_KEY is not set.\n' +
        '1. Create a TEST key in the dashboard: Developers > API keys.\n' +
        '2. Copy .env.example to .env and paste the key after CASHEW_SECRET_KEY=\n' +
        '3. Run node server.js again.',
    );
  }
  const shape = /^sk_(test|live)_[A-Za-z0-9_-]{16,}$/.exec(key);
  if (!shape) {
    fail(
      /replace|your_|example|placeholder|x{4}/i.test(key)
        ? 'CASHEW_SECRET_KEY is still the placeholder from .env.example. Paste your own test key (Developers > API keys).'
        : 'CASHEW_SECRET_KEY must be a Cash.ew secret key: it starts with sk_test_ (test mode) or sk_live_ (live mode).',
    );
  }
  const mode = shape[1];

  let base;
  try {
    base = new URL(env.CASHEW_BASE_URL || 'http://localhost:5173');
  } catch {
    fail('CASHEW_BASE_URL is not a valid URL. Example: http://localhost:5173');
  }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    fail('CASHEW_BASE_URL must be an http(s) URL without credentials.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (mode === 'live' && base.protocol !== 'https:' && !local) {
    fail('Refusing to send a LIVE key over plain http. Use an https:// CASHEW_BASE_URL.');
  }

  const rawPort = (env.PORT ?? '3000').trim();
  if (!/^\d{1,5}$/.test(rawPort) || Number(rawPort) > 65535) fail('PORT must be a number between 0 and 65535.');

  let shopUrl = null;
  if (env.SHOP_URL) {
    try {
      shopUrl = new URL(env.SHOP_URL);
    } catch {
      fail('SHOP_URL must be a valid URL such as https://shop.example.com');
    }
    if (!['http:', 'https:'].includes(shopUrl.protocol)) fail('SHOP_URL must be an http(s) URL.');
  }

  // Optional: the signing secret of your webhook endpoint (shown once when you add it). Without it, /webhooks/cashew answers 503.
  let webhookSecret = (env.CASHEW_WEBHOOK_SECRET || '').trim() || null;
  if (webhookSecret && /replace_me|your_|placeholder/i.test(webhookSecret)) {
    console.warn(
      'CASHEW_WEBHOOK_SECRET is still the placeholder from .env.example: webhooks stay off until you paste your endpoint secret.',
    );
    webhookSecret = null;
  }
  if (webhookSecret && webhookSecret.length < 16)
    fail('CASHEW_WEBHOOK_SECRET looks wrong: paste the whole signing secret of your endpoint (it starts with cwhs_).');

  const timeout = Number(env.CASHEW_TIMEOUT_MS || 10_000);
  return {
    key,
    webhookSecret,
    mode,
    baseUrl: base.origin + base.pathname.replace(/\/+$/, ''),
    port: Number(rawPort),
    host: env.HOST || '127.0.0.1',
    shopOrigin: shopUrl ? shopUrl.origin : null,
    timeoutMs: Number.isFinite(timeout) ? Math.min(Math.max(timeout, 100), 60_000) : 10_000,
  };
}

loadDotEnv(join(ROOT, '.env'));
const config = readConfig(process.env);

if (!existsSync(PUBLIC_DIR)) fail('The public/ folder is missing next to server.js.');

// ---------------------------------------------------------------------------------------------------------------------
// Catalogue and orders (in memory: use a database in production)
// ---------------------------------------------------------------------------------------------------------------------

/** Prices live on the server. Amounts are integers in minor units (cents): 2500 = 25.00. */
const PRODUCTS = [
  { id: 'tee', name: 'Cash.ew T-shirt', description: 'Soft organic cotton, orange logo.', amount: 2500, currency: 'usd' },
  { id: 'mug', name: 'Orange mug', description: 'Ceramic, 350 ml, dishwasher safe.', amount: 1200, currency: 'usd' },
  { id: 'stickers', name: 'Sticker pack', description: 'Ten waterproof stickers.', amount: 499, currency: 'eur' },
];
const PRODUCT_BY_ID = new Map(PRODUCTS.map((p) => [p.id, p]));
const MAX_QUANTITY = 10;

const ORDER_ID_RE = /^ord_[a-f0-9]{32}$/;
const SESSION_ID_RE = /^(?:cashew_id_[A-Za-z0-9]{15}|pay_[A-Za-z0-9_-]{8,64})$/;
const SESSION_STATUSES = new Set(['open', 'succeeded', 'failed', 'refunded', 'expired']);
const MAX_ORDERS = 500;
/** orderId -> { sessionId, amount, currency, lastEvent? }. The orderId is random, so it is also the (unguessable) handle for the status page. */
const orders = new Map();
/** sessionId -> orderId: webhook events name the payment session, not your order. */
const orderBySession = new Map();

function rememberOrder(orderId, order) {
  if (orders.size >= MAX_ORDERS) {
    const oldest = orders.keys().next().value;
    orderBySession.delete(orders.get(oldest)?.sessionId);
    orders.delete(oldest);
  }
  orders.set(orderId, order);
  orderBySession.set(order.sessionId, orderId);
}

// ---------------------------------------------------------------------------------------------------------------------
// Talking to the Cash.ew API
// ---------------------------------------------------------------------------------------------------------------------

class HttpError extends Error {
  constructor(status, code, message, extra = {}, headers = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
    this.headers = headers;
  }
}

const UNAVAILABLE = () => new HttpError(502, 'upstream_unavailable', 'Payments are temporarily unavailable. Please try again in a moment.');

/** One call to the Cash.ew API with the secret key. Returns { status, json, retryAfter }; throws a friendly HttpError on network trouble. */
async function cashew(method, path, { body, idempotencyKey } = {}) {
  const headers = { Authorization: `Bearer ${config.key}`, Accept: 'application/json', 'User-Agent': 'cashew-example-shop/1.0' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  try {
    const response = await fetch(config.baseUrl + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error', // never follow a redirect: it could carry the key to another host
      signal: AbortSignal.timeout(config.timeoutMs),
    });
    const text = await response.text();
    let json = null;
    try {
      json = text.length <= 1_000_000 ? JSON.parse(text) : null;
    } catch {
      json = null; // not JSON: treated as a failure below
    }
    return { status: response.status, json, retryAfter: response.headers.get('retry-after') };
  } catch (err) {
    console.error(`Could not reach the Cash.ew API (${err?.name === 'TimeoutError' ? 'timeout' : 'network error'}).`);
    throw UNAVAILABLE();
  }
}

/** Turns an unexpected Cash.ew answer into an error that is safe to show in the browser (no keys, no upstream internals). */
function problemFrom({ status, json, retryAfter }) {
  const code = typeof json?.error?.code === 'string' ? json.error.code.slice(0, 60) : 'unknown';
  console.error(
    `Cash.ew answered ${status} ${code}${json?.error?.requestId ? ` (request ${String(json.error.requestId).slice(0, 64)})` : ''}`,
  );
  if (status === 401) {
    return new HttpError(502, 'payments_misconfigured', 'The shop could not sign in to Cash.ew. The owner must check CASHEW_SECRET_KEY.');
  }
  if (status === 400) {
    const fields = {};
    for (const [name, message] of Object.entries(json?.error?.fields ?? {}).slice(0, 10)) {
      if (/^[A-Za-z0-9_.-]{1,40}$/.test(name) && typeof message === 'string') fields[name] = message.slice(0, 200);
    }
    return new HttpError(422, 'validation_error', 'Cash.ew did not accept this order.', { fields });
  }
  if (status === 403) return new HttpError(502, 'payments_unavailable', 'This account cannot take payments in this mode yet.');
  if (status === 404) return new HttpError(404, 'not_found', 'Order not found.');
  if (status === 409) return new HttpError(409, 'conflict', 'This payment cannot be changed (for example it was already refunded).');
  if (status === 429) {
    const seconds = Math.min(Math.max(Math.ceil(Number(retryAfter)) || 5, 1), 120);
    return new HttpError(
      429,
      'rate_limited',
      `Too many requests. Please wait ${seconds} seconds and try again.`,
      { retryAfter: seconds },
      {
        'Retry-After': String(seconds),
      },
    );
  }
  return UNAVAILABLE();
}

/** A checkout URL we are willing to send the customer to: https (or http on localhost) and a /pay/ path on the Cash.ew host. */
function isSafeCheckoutUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    return (
      (url.protocol === 'https:' || (url.protocol === 'http:' && local)) &&
      !url.username &&
      !url.password &&
      url.pathname.startsWith('/pay/')
    );
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------------------------------

/** Reads { productId, quantity } from the browser and checks them against the catalogue. Everything else the browser sends is ignored. */
function parseOrder(input) {
  const product = typeof input.productId === 'string' ? PRODUCT_BY_ID.get(input.productId) : undefined;
  if (!product)
    throw new HttpError(400, 'validation_error', 'Choose one of the products from the shop.', {
      fields: { productId: 'Unknown product.' },
    });
  const { quantity } = input;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    throw new HttpError(400, 'validation_error', `Quantity must be a whole number from 1 to ${MAX_QUANTITY}.`, {
      fields: { quantity: `Use a whole number from 1 to ${MAX_QUANTITY}.` },
    });
  }
  return { product, quantity };
}

/** POST /api/checkout  { productId, quantity }  ->  { checkoutUrl, orderId } */
async function createCheckout(req) {
  const { product, quantity } = parseOrder(await readJson(req));

  // The price comes from OUR catalogue. Whatever amount the browser sends is ignored.
  const amount = product.amount * quantity;
  const orderId = `ord_${randomBytes(16).toString('hex')}`;
  const result = await cashew('POST', '/v1/payment-sessions', {
    // Same order id -> same key: if this request is repeated, Cash.ew returns the original session instead of a second one.
    idempotencyKey: `order-${orderId}`,
    body: {
      amount,
      currency: product.currency,
      description: `${product.name} x ${quantity}`,
      metadata: { order_id: orderId, product_id: product.id },
      returnUrl: `${shopOrigin}/complete.html?order=${orderId}`,
    },
  });
  const session = result.json;
  if (result.status !== 201 && result.status !== 200) throw problemFrom(result);
  if (!SESSION_ID_RE.test(session?.id ?? '') || !isSafeCheckoutUrl(session?.checkoutUrl)) throw UNAVAILABLE();

  rememberOrder(orderId, { sessionId: session.id, amount, currency: product.currency.toUpperCase() });
  return [201, { checkoutUrl: session.checkoutUrl, orderId }];
}

/** GET /api/orders/:orderId -> { status, amount, currency, refundable }. The status comes from the Cash.ew API: it is the truth. */
async function orderStatus(orderId) {
  const order = orders.get(orderId);
  if (!order) throw new HttpError(404, 'not_found', 'Order not found.');
  const result = await cashew('GET', `/v1/payment-sessions/${encodeURIComponent(order.sessionId)}`);
  const session = result.json;
  if (result.status !== 200) throw problemFrom(result);
  if (session?.id !== order.sessionId || !SESSION_STATUSES.has(session.status)) throw UNAVAILABLE();
  return [
    200,
    {
      status: session.status,
      amount: Number.isInteger(session.amount) ? session.amount : order.amount,
      currency: typeof session.currency === 'string' ? session.currency.slice(0, 3) : order.currency,
      refundable: config.mode === 'test' && session.status === 'succeeded',
      ...(order.lastEvent ? { lastEvent: order.lastEvent } : {}),
    },
  ];
}

/** POST /api/orders/:orderId/refund (test keys only): refunds what is left of a succeeded payment. */
async function refundOrder(req, orderId) {
  await readJson(req); // also enforces "JSON only", which blocks plain cross-site form posts
  if (config.mode !== 'test') throw new HttpError(403, 'refund_disabled', 'Refunds from this example only work with test keys.');
  const order = orders.get(orderId);
  if (!order) throw new HttpError(404, 'not_found', 'Order not found.');
  const result = await cashew('POST', `/v1/payment-sessions/${encodeURIComponent(order.sessionId)}/refunds`, { body: {} });
  if (result.status !== 201) throw problemFrom(result);
  return [200, { refunded: true }];
}

// ---------------------------------------------------------------------------------------------------------------------
// Webhooks: Cash.ew calls THIS server (POST /webhooks/cashew) when a payment succeeds, fails or is refunded
// ---------------------------------------------------------------------------------------------------------------------

const WEBHOOK_TOLERANCE_SECONDS = 300; // reject signatures older (or newer) than this: replay protection
const MAX_WEBHOOK_BYTES = 128 * 1024;
const MAX_REMEMBERED_EVENTS = 1000;
/** Event ids we already handled. In production keep them in your database with a UNIQUE constraint on the id. */
const handledEvents = new Set();

/**
 * Header: "Cash.ew-Signature: t=<unix seconds>,v1=<hex>[,v1=<hex>]" (several v1 while a secret is being rolled).
 * v1 = hex( HMAC-SHA256( secret, "<t>." + rawBody ) ). Returns 'ok', 'malformed', 'stale' or 'mismatch'.
 */
function verifyWebhook(rawBody, header, secret, nowSeconds = Date.now() / 1000) {
  let timestamp = null;
  const signatures = [];
  for (const part of String(header ?? '')
    .slice(0, 1024)
    .split(',')) {
    const eq = part.indexOf('=');
    if (eq < 0) return 'malformed';
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name === 't' && /^\d{1,12}$/.test(value) && timestamp === null) timestamp = Number(value);
    else if (name === 'v1' && /^[0-9a-f]{64}$/i.test(value)) signatures.push(value);
  }
  if (timestamp === null || signatures.length === 0) return 'malformed';
  if (Math.abs(nowSeconds - timestamp) > WEBHOOK_TOLERANCE_SECONDS) return 'stale';
  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
  let ok = false;
  for (const hex of signatures) {
    const given = Buffer.from(hex, 'hex');
    if (given.length === expected.length && timingSafeEqual(given, expected)) ok = true; // constant-time compare
  }
  return ok ? 'ok' : 'mismatch';
}

/** Reads the RAW request body (bytes). The signature covers these exact bytes, so nothing may parse or change them first. */
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const tooBig = () => new HttpError(413, 'payload_too_large', 'The request body is too large.');
    if (Number(req.headers['content-length'] ?? 0) > limit) return reject(tooBig());
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) reject(tooBig());
      else chunks.push(chunk);
    });
    req.on('error', () => reject(new HttpError(400, 'invalid_request', 'The request could not be read.')));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

/** Asks the API what is true now. An event is a hint: confirm with the API before shipping anything or moving money. */
async function confirmWithApi(order) {
  try {
    const result = await cashew('GET', `/v1/payment-sessions/${encodeURIComponent(order.sessionId)}`);
    const session = result.json;
    if (result.status === 200 && session?.id === order.sessionId && session.amount === order.amount) {
      console.log(`Webhook confirmed with the API: payment is ${String(session.status).slice(0, 20)}`);
    }
  } catch {
    /* the API is unreachable: the order page will check again when the customer looks at it */
  }
}

/** Updates the in-memory order from a VERIFIED event. Events for things this shop did not create are ignored. */
function applyEvent(event) {
  const object = event.data?.object;
  if (!['payment.succeeded', 'payment.failed', 'payment.refunded'].includes(event.type) || !object) return; // e.g. webhook.test
  const sessionId = event.type === 'payment.refunded' ? object.paymentId : object.id;
  const orderId = typeof sessionId === 'string' ? orderBySession.get(sessionId) : undefined;
  const order = orderId ? orders.get(orderId) : undefined;
  if (!order) return;
  order.lastEvent = event.type;
  console.log(`Webhook ${event.type} applied to an order of this shop`);
  void confirmWithApi(order); // after we answer: do not keep Cash.ew waiting
}

/** POST /webhooks/cashew -> 200 as soon as the event is verified and recorded. Anything unverified is rejected with a bare 400. */
async function receiveWebhook(req) {
  if (!config.webhookSecret) {
    throw new HttpError(503, 'webhooks_not_configured', 'Set CASHEW_WEBHOOK_SECRET to receive webhooks.');
  }
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'unsupported_media_type', 'Send JSON with Content-Type: application/json.');
  }
  const raw = await readRaw(req, MAX_WEBHOOK_BYTES);
  const verdict = verifyWebhook(raw, req.headers['cash.ew-signature'], config.webhookSecret);
  if (verdict !== 'ok') {
    console.error(`Webhook rejected (${verdict}).`);
    throw new HttpError(400, 'invalid_signature', 'Invalid signature.');
  }
  let event;
  try {
    event = JSON.parse(raw.toString('utf8')); // parse only AFTER the signature checked out
  } catch {
    event = null;
  }
  if (!event || typeof event.id !== 'string' || typeof event.type !== 'string' || event.object !== 'event') {
    throw new HttpError(400, 'invalid_event', 'The event is not valid.');
  }
  if (handledEvents.has(event.id)) return [200, { received: true, duplicate: true }]; // a retry or a resend: already handled
  applyEvent(event);
  if (handledEvents.size >= MAX_REMEMBERED_EVENTS) handledEvents.delete(handledEvents.values().next().value);
  handledEvents.add(event.id);
  return [200, { received: true }];
}

// ---------------------------------------------------------------------------------------------------------------------
// HTTP plumbing: validation, security headers, static files
// ---------------------------------------------------------------------------------------------------------------------

const MAX_BODY_BYTES = 4096;
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
    "form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

/** Files the server may serve: exactly the files inside public/ (a plain lookup table, so no user input ever becomes a file path). */
const STATIC_FILES = new Map();
for (const entry of readdirSync(PUBLIC_DIR, { withFileTypes: true })) {
  const ext = /\.[a-z0-9]+$/.exec(entry.name)?.[0];
  if (entry.isFile() && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(entry.name) && ext && CONTENT_TYPES[ext]) {
    STATIC_FILES.set(`/${entry.name}`, entry.name);
  }
}
if (STATIC_FILES.has('/index.html')) STATIC_FILES.set('/', 'index.html');

function send(res, status, body, headers = {}) {
  const payload = Buffer.from(body);
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Length': payload.length, ...headers });
  res.end(payload);
}

function sendJson(res, status, data, headers = {}) {
  send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
}

function sendError(res, err) {
  const headers = err.status === 413 ? { Connection: 'close' } : {};
  sendJson(res, err.status, { error: { code: err.code, message: err.message, ...err.extra } }, { ...headers, ...err.headers });
}

/** Reads a small JSON object body. Only application/json, at most MAX_BODY_BYTES. */
function readJson(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) {
      return reject(new HttpError(415, 'unsupported_media_type', 'Send JSON with Content-Type: application/json.'));
    }
    const tooBig = () => new HttpError(413, 'payload_too_large', 'The request body is too large.');
    if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) return reject(tooBig());
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) reject(tooBig());
      else chunks.push(chunk);
    });
    req.on('error', () => reject(new HttpError(400, 'invalid_request', 'The request could not be read.')));
    req.on('end', () => {
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
        resolve(value);
      } catch {
        reject(new HttpError(400, 'invalid_json', 'The request body must be a JSON object.'));
      }
    });
  });
}

/** "/a%2fb?x=1" -> "/a/b". Returns null for anything that is not a plain origin-form path. */
function pathOf(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl[0] !== '/' || rawUrl[1] === '/') return null;
  const q = rawUrl.indexOf('?');
  try {
    const path = decodeURIComponent(q === -1 ? rawUrl : rawUrl.slice(0, q));
    return path.includes('\0') ? null : path;
  } catch {
    return null;
  }
}

let shopOrigin = config.shopOrigin; // set once the server is listening (the port may be chosen by the system)
let allowedHosts = new Set();
let allowedOrigins = new Set();

/**
 * Local servers that hold a secret must not be driven by other websites. We only answer our own host names (this blocks DNS
 * rebinding) and, for POST, only same-origin browser requests (this blocks cross-site requests).
 */
function checkOrigin(req) {
  if (!allowedHosts.has(String(req.headers.host ?? '').toLowerCase())) throw new HttpError(403, 'host_not_allowed', 'Unknown host.');
  if (req.method !== 'POST') return;
  const origin = req.headers.origin;
  if ((origin && !allowedOrigins.has(origin)) || ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) {
    throw new HttpError(403, 'cross_origin_blocked', 'Cross-site requests are not allowed.');
  }
}

/** Resolves to [status, payload, label]; `label` is what gets logged (never ids or secrets). */
async function handle(req, path) {
  if (path === '/api/products') {
    if (req.method !== 'GET') throw methodNotAllowed('GET');
    return [200, { products: PRODUCTS }, path];
  }
  if (path === '/api/checkout') {
    if (req.method !== 'POST') throw methodNotAllowed('POST');
    return [...(await createCheckout(req)), path];
  }
  const order = /^\/api\/orders\/(ord_[a-f0-9]{32})(\/refund)?$/.exec(path);
  if (order && ORDER_ID_RE.test(order[1])) {
    const wanted = order[2] ? 'POST' : 'GET';
    if (req.method !== wanted) throw methodNotAllowed(wanted);
    const result = order[2] ? await refundOrder(req, order[1]) : await orderStatus(order[1]);
    return [...result, `/api/orders/:id${order[2] ?? ''}`];
  }
  throw new HttpError(404, 'not_found', 'Not found.');
}

const methodNotAllowed = (allow) => new HttpError(405, 'method_not_allowed', 'Method not allowed.', {}, { Allow: allow });

async function serveStatic(res, path) {
  const name = STATIC_FILES.get(path);
  if (!name) {
    send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    return '(not found)';
  }
  const body = await readFile(join(PUBLIC_DIR, name));
  send(res, 200, body, { 'Content-Type': CONTENT_TYPES[/\.[a-z0-9]+$/.exec(name)[0]], 'Cache-Control': 'no-cache' });
  return path;
}

const server = createServer(async (req, res) => {
  let label = '(rejected)';
  res.on('finish', () => console.log(`${req.method} ${label} -> ${res.statusCode}`));
  try {
    if (req.method !== 'GET' && req.method !== 'POST') throw methodNotAllowed('GET, POST');
    const path = pathOf(req.url);
    if (path === null) throw new HttpError(400, 'invalid_request', 'Bad request.');
    if (path === '/webhooks/cashew') {
      // Called by Cash.ew's servers, not by a browser, and possibly through a tunnel with another host name: no Origin/Host checks here.
      // The signature is what authenticates this request.
      if (req.method !== 'POST') throw methodNotAllowed('POST');
      label = path;
      const [status, payload] = await receiveWebhook(req);
      return sendJson(res, status, payload);
    }
    checkOrigin(req);
    if (path.startsWith('/api/')) {
      const [status, payload, routeLabel] = await handle(req, path);
      label = routeLabel;
      sendJson(res, status, payload);
    } else if (req.method === 'GET') {
      label = await serveStatic(res, path);
    } else {
      throw methodNotAllowed('GET');
    }
  } catch (err) {
    if (res.headersSent) return res.destroy();
    if (err instanceof HttpError) return sendError(res, err);
    console.error('Unexpected error:', err?.name);
    sendError(res, new HttpError(500, 'internal_error', 'Something went wrong on the server.'));
  }
});

server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;

server.on('error', (err) => {
  fail(
    err.code === 'EADDRINUSE'
      ? `Port ${config.port} is already in use. Set another PORT.`
      : `Could not start the server: ${err.code ?? err.message}`,
  );
});

server.listen(config.port, config.host, () => {
  const { port } = server.address();
  shopOrigin ??= `http://localhost:${port}`;
  const own = ['localhost', '127.0.0.1', '[::1]'].map((name) => new URL(`http://${name}:${port}`));
  allowedHosts = new Set([...own.map((url) => url.host), new URL(shopOrigin).host]);
  allowedOrigins = new Set([...own.map((url) => url.origin), shopOrigin]);
  if (config.mode === 'live') {
    console.warn('\n  !!! LIVE KEY IN USE: payments made here move REAL money. Use a test key (sk_test_) while you build. !!!\n');
  }
  console.log('Cash.ew example shop');
  console.log(`  Mode:      ${config.mode.toUpperCase()}`);
  console.log(`  API:       ${config.baseUrl}`);
  console.log(`  Listening on http://localhost:${port}`);
  console.log(
    `  Webhooks:  ${config.webhookSecret ? 'POST /webhooks/cashew (signature verified)' : 'off (set CASHEW_WEBHOOK_SECRET to turn them on)'}`,
  );
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
