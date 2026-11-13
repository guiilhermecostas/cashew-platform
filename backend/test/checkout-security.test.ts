import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiClient, ORIGIN, approvedUser, createApiKey, makeApp, type TestCtx } from './helpers.js';

const csp = (r: { headers: Record<string, unknown> }) => String(r.headers['content-security-policy']);
const directive = (policy: string, name: string) =>
  policy
    .split(/;\s*/)
    .map((d) => d.trim().split(/\s+/))
    .find((d) => d[0] === name)
    ?.slice(1) ?? null;

describe('CSP: relaxed for the hosted checkout only', () => {
  let t: TestCtx;
  beforeAll(async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cashew-web-'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>');
    writeFileSync(join(dist, 'app.js'), 'console.log(1)');
    t = await makeApp({ WEB_DIST: dist });
  });
  afterAll(async () => {
    await t.app.close();
  });
  const get = (url: string) => t.app.inject({ method: 'GET', url });

  it('/pay/* HTML allows Stripe (script, frame, connect, img) and keeps everything else strict', async () => {
    for (const url of ['/pay/pay_abcdefghijklmnopqrstuv', '/pay/pay_abcdefghijklmnopqrstuv?x=1', '/pay/', '/pay']) {
      const r = await get(url);
      expect(r.statusCode, url).toBe(200);
      expect(String(r.headers['content-type'])).toContain('text/html');
      const p = csp(r);
      expect(directive(p, 'script-src')).toEqual(["'self'", 'https://js.stripe.com']);
      expect(directive(p, 'frame-src')).toEqual(['https://js.stripe.com', 'https://hooks.stripe.com']);
      expect(directive(p, 'connect-src')).toEqual(["'self'", 'https://api.stripe.com', 'https://m.stripe.network']);
      expect(directive(p, 'img-src')).toEqual(["'self'", 'data:', 'https://*.stripe.com']);
      expect(directive(p, 'style-src-attr')).toEqual(["'unsafe-inline'"]);
      // unchanged
      expect(directive(p, 'default-src')).toEqual(["'self'"]);
      expect(directive(p, 'style-src')).toEqual(["'self'"]);
      expect(directive(p, 'font-src')).toEqual(["'self'"]);
      expect(directive(p, 'frame-ancestors')).toEqual(["'none'"]);
      expect(directive(p, 'object-src')).toEqual(["'none'"]);
      expect(directive(p, 'base-uri')).toEqual(["'none'"]);
      expect(directive(p, 'form-action')).toEqual(["'self'"]);
      expect(p).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline|\*(?!\.stripe)/);
    }
  });

  it('every other route keeps the strict policy (no Stripe hosts anywhere)', async () => {
    for (const url of [
      '/',
      '/login',
      '/payments',
      '/payx/1',
      '/index.html',
      '/app.js',
      '/api/health',
      '/v1/balance',
      '/api/nope',
      '/nope',
    ]) {
      const r = await get(url);
      const p = csp(r);
      expect(p, url).not.toContain('stripe');
      expect(directive(p, 'script-src'), url).toEqual(["'self'"]);
      expect(directive(p, 'connect-src'), url).toEqual(["'self'"]);
      expect(directive(p, 'frame-src'), url).toBeNull();
      expect(directive(p, 'frame-ancestors'), url).toEqual(["'none'"]);
    }
  });

  it('the relaxed policy is not applied to JSON under /pay or to the public checkout API', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/pay/pay_abcdefghijklmnopqrstuv' });
    expect(csp(r)).not.toContain('stripe');
    const c = await get('/api/checkout/pay_abcdefghijklmnopqrstuv');
    expect(c.statusCode).toBe(404);
    expect(csp(c)).not.toContain('stripe');
  });
});

describe('rate limits (real limits: the test app is built in development mode)', () => {
  let t: TestCtx;
  beforeAll(async () => {
    t = await makeApp({ NODE_ENV: 'development', LOG_LEVEL: 'silent' });
  });
  afterAll(async () => {
    await t.app.close();
  });
  async function key(ip: string) {
    const u = await approvedUser(t);
    return new ApiClient(t.app, await createApiKey(u.c, 'test'), { ip });
  }

  it('API keys: 100 requests/min per key; another key is unaffected; the error is the standard envelope', async () => {
    const a = await key('10.1.0.1'),
      b = await key('10.1.0.1'); // same IP, different keys
    for (let i = 0; i < 100; i++) expect((await a.get('/v1/balance')).status).toBe(200);
    const over = await a.get('/v1/balance');
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('rate_limited');
    expect(over.headers['retry-after']).toBeTruthy();
    expect((await b.get('/v1/balance')).status).toBe(200);
  });

  it('creating sessions: 30/min per key', async () => {
    const a = await key('10.1.0.2');
    for (let i = 0; i < 30; i++) expect((await a.post('/v1/payment-sessions', { amount: 100, currency: 'usd' })).status).toBe(201);
    const over = await a.post('/v1/payment-sessions', { amount: 100, currency: 'usd' });
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('rate_limited');
    expect((await a.get('/v1/payment-sessions')).status).toBe(200); // reading is a different bucket
  });

  it('failed authentication attempts are limited per IP (30/min), valid keys from other IPs still work', async () => {
    const attacker = new ApiClient(t.app, `sk_test_${'B'.repeat(43)}`, { ip: '10.1.0.3' });
    for (let i = 0; i < 30; i++) expect((await attacker.get('/v1/balance')).status).toBe(401);
    const blocked = await attacker.get('/v1/balance');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('rate_limited');
    expect((await (await key('10.1.0.4')).get('/v1/balance')).status).toBe(200);
  });

  it('public checkout: 30 page loads/min per IP, the sandbox-confirm endpoint 20/min', async () => {
    const pub = (ip: string) => new ApiClient(t.app, null, { ip });
    const id = `pay_${'A'.repeat(22)}`;
    const a = pub('10.1.0.5');
    for (let i = 0; i < 30; i++) expect((await a.get(`/api/checkout/${id}`)).status).toBe(404);
    expect((await a.get(`/api/checkout/${id}`)).status).toBe(429);
    expect((await pub('10.1.0.6').get(`/api/checkout/${id}`)).status).toBe(404); // another IP
    const c = pub('10.1.0.7');
    for (let i = 0; i < 20; i++)
      expect((await c.post(`/api/checkout/${id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN })).status).toBe(404);
    expect((await c.post(`/api/checkout/${id}/sandbox-confirm`, { scenario: 'success' }, { origin: ORIGIN })).status).toBe(429);
  });

  it('webhook endpoint is rate limited generously per IP (600/min)', async () => {
    const r = await t.app.inject({
      method: 'POST',
      url: '/webhooks/stripe/test',
      headers: { 'content-type': 'application/json' },
      payload: '{}',
      remoteAddress: '10.1.0.8',
    });
    expect(r.statusCode).toBe(503); // no Stripe keys in this app: reachable, but not configured
    expect(r.headers['x-ratelimit-limit']).toBe('600');
  });
});
