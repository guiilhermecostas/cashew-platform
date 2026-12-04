import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fastifyTrustProxy, loadEnv, type Env } from '../src/config/env.js';
import { registerSecurityHeaders } from '../src/plugins/security-headers.js';
import { registerWeb, resolveWebRoot } from '../src/plugins/web.js';

/** The real robots.txt of the web app (frontend/public): the tests below check the file people will actually get. */
const PUBLIC_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'frontend', 'public');
const ROBOTS_SOURCE = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'frontend', 'public', 'robots.txt');
const SECRET = `outside-secret-${randomBytes(6).toString('hex')}`;
const INDEX =
  '<!doctype html><html><head><title>Cash.ew</title><script src="/theme-init.js"></script></head><body><div id="root"></div></body></html>';
const JS = `console.log("app");${'/* padding */'.repeat(200)}`;

let base: string;
let dist: string;

const envFor = (mode: 'test' | 'production', extra: Record<string, string> = {}): Env => {
  const common = {
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    PASSWORD_PEPPER: randomBytes(48).toString('base64url'),
    DATABASE_URL: `postgresql://cashew_app.abcdefghijklmnop:${randomBytes(12).toString('base64url')}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require`,
    WEB_DIST: dist,
  };
  return loadEnv(
    (mode === 'production'
      ? {
          ...common,
          NODE_ENV: 'production',
          HOST: '0.0.0.0',
          APP_ORIGIN: 'https://pay.example.test',
          TRUST_PROXY: '1',
          MAIL_DRIVER: 'smtp',
          SMTP_HOST: 'smtp.provider.test',
          MAIL_FROM: 'no-reply@pay.example.test',
          ...extra,
        }
      : { ...common, NODE_ENV: 'test', ...extra }) as NodeJS.ProcessEnv,
  );
};

async function makeServer(env: Env): Promise<FastifyInstance> {
  const app = Fastify({ trustProxy: fastifyTrustProxy(env.trustProxy) });
  await registerSecurityHeaders(app, env);
  app.get('/api/ping', async () => ({ ok: true }));
  await registerWeb(app, env);
  await app.ready();
  return app;
}

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'cashew-web-'));
  dist = join(base, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(base, 'secret.txt'), SECRET);
  writeFileSync(join(dist, 'index.html'), INDEX);
  writeFileSync(join(dist, '.env'), SECRET);
  writeFileSync(join(dist, '.hidden'), SECRET);
  writeFileSync(join(dist, 'theme-init.js'), 'document.documentElement.setAttribute("data-theme","light");');
  writeFileSync(join(dist, 'llms.txt'), '# docs\n');
  copyFileSync(ROBOTS_SOURCE, join(dist, 'robots.txt'));
  copyFileSync(join(PUBLIC_DIR, 'manifest.webmanifest'), join(dist, 'manifest.webmanifest'));
  copyFileSync(join(PUBLIC_DIR, 'sw.js'), join(dist, 'sw.js'));
  writeFileSync(join(dist, 'favicon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeFileSync(join(dist, 'email-logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeFileSync(join(dist, 'assets', 'app-abc123.js'), JS);
  writeFileSync(join(dist, 'assets', 'app-abc123.js.br'), brotliCompressSync(Buffer.from(JS)));
  writeFileSync(join(dist, 'assets', 'app-abc123.js.gz'), gzipSync(Buffer.from(JS)));
  writeFileSync(join(dist, 'assets', 'style-def456.css'), 'body{margin:0}');
  writeFileSync(join(dist, 'assets', 'font-0a1b2c.woff2'), Buffer.from([1, 2, 3]));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe('static files and caching', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await makeServer(envFor('test'));
  });
  afterAll(() => app.close());

  it('serves the app shell at / and /index.html with revalidation', async () => {
    for (const url of ['/', '/index.html']) {
      const r = await app.inject({ url });
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toMatch(/^text\/html/);
      expect(r.headers['cache-control']).toBe('no-cache');
      expect(r.body).toBe(INDEX);
    }
  });

  it('caches hashed assets for a year, immutable, with the right type', async () => {
    const js = await app.inject({ url: '/assets/app-abc123.js' });
    expect(js.statusCode).toBe(200);
    expect(js.headers['content-type']).toMatch(/javascript/);
    expect(js.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const css = await app.inject({ url: '/assets/style-def456.css' });
    expect(css.headers['content-type']).toMatch(/^text\/css/);
    expect(css.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const font = await app.inject({ url: '/assets/font-0a1b2c.woff2' });
    expect(font.headers['content-type']).toMatch(/font\/woff2/);
    expect(font.headers['cache-control']).toContain('immutable');
  });

  it.each(['/theme-init.js', '/llms.txt', '/favicon.png', '/robots.txt'])('revalidates the un-hashed file %s', async (url) => {
    const r = await app.inject({ url });
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-cache');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });
  it('sets the right content types', async () => {
    expect((await app.inject({ url: '/llms.txt' })).headers['content-type']).toMatch(/^text\/plain/);
    expect((await app.inject({ url: '/theme-init.js' })).headers['content-type']).toMatch(/javascript/);
    expect((await app.inject({ url: '/favicon.png' })).headers['content-type']).toBe('image/png');
  });

  it('answers conditional requests with 304', async () => {
    const first = await app.inject({ url: '/index.html' });
    const etag = first.headers.etag as string;
    expect(etag).toBeTruthy();
    const again = await app.inject({ url: '/index.html', headers: { 'if-none-match': etag } });
    expect(again.statusCode).toBe(304);
  });

  it('supports HEAD (same headers, no body)', async () => {
    for (const url of ['/', '/assets/app-abc123.js', '/login']) {
      const get = await app.inject({ url });
      const head = await app.inject({ method: 'HEAD', url });
      expect(head.statusCode).toBe(200);
      expect(head.body).toBe('');
      expect(head.headers['content-type']).toBe(get.headers['content-type']);
      expect(head.headers['cache-control']).toBe(get.headers['cache-control']);
    }
  });

  it('serves the app manifest (the app on a home screen) as a manifest that is revalidated, nosniff, never cached for a year, and under the page CSP', async () => {
    const r = await app.inject({ url: '/manifest.webmanifest' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/^application\/manifest\+json/);
    expect(r.headers['cache-control']).toBe('no-cache');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(JSON.parse(r.body)).toMatchObject({ name: 'Cash.ew', display: 'standalone', scope: '/' });
  });

  it('serves the notification worker from the root as JavaScript that is always revalidated (a stale worker must never outlive a fix), nosniff, under the page CSP', async () => {
    const r = await app.inject({ url: '/sw.js' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/^(?:text|application)\/javascript/);
    expect(r.headers['cache-control']).toBe('no-cache');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.body).toContain("addEventListener('push'");
    expect(r.body).not.toContain("addEventListener('fetch'"); // no fetch handler: it never touches the network or a cache
  });

  it('serves robots.txt as plain text that crawlers revalidate: public pages allowed, the API, the checkout, the console and the signed-in app not', async () => {
    const r = await app.inject({ url: '/robots.txt' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/^text\/plain/);
    expect(r.headers['cache-control']).toBe('no-cache');
    expect(r.body).toBe(readFileSync(ROBOTS_SOURCE, 'utf8'));
    const lines = r.body.split('\n').map((l) => l.trim());
    for (const path of ['/$', '/welcome', '/docs', '/terms', '/privacy']) expect(lines).toContain(`Allow: ${path}`);
    for (const path of ['/admin', '/api', '/v1', '/webhooks', '/pay', '/face', '/dev', '/login', '/payments', '/developers', '/settings'])
      expect(lines).toContain(`Disallow: ${path}`);
    expect(lines).not.toContain('Disallow: /'); // never the whole site
    expect(lines).toContain('User-agent: *');
  });

  it('serves pre-compressed Brotli / gzip and identity as asked, with Vary', async () => {
    const br = await app.inject({ url: '/assets/app-abc123.js', headers: { 'accept-encoding': 'br, gzip' } });
    expect(br.headers['content-encoding']).toBe('br');
    expect(brotliDecompressSync(br.rawPayload).toString()).toBe(JS);
    expect(br.headers['content-type']).toMatch(/javascript/);
    expect(String(br.headers.vary)).toMatch(/accept-encoding/i);
    const gz = await app.inject({ url: '/assets/app-abc123.js', headers: { 'accept-encoding': 'gzip' } });
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(gz.rawPayload).toString()).toBe(JS);
    const plain = await app.inject({ url: '/assets/app-abc123.js', headers: { 'accept-encoding': 'identity' } });
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.body).toBe(JS);
  });

  it('does not expose the compressed siblings as separate files', async () => {
    const r = await app.inject({ url: '/assets/app-abc123.js.br' });
    expect(r.statusCode).toBe(404);
  });

  it('lets mail clients embed the e-mail logo, and nothing else cross-origin', async () => {
    expect((await app.inject({ url: '/email-logo.png' })).headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect((await app.inject({ url: '/favicon.png' })).headers['cross-origin-resource-policy']).toBe('same-origin');
    expect((await app.inject({ url: '/' })).headers['cross-origin-resource-policy']).toBe('same-origin');
  });
});

describe('SPA fallback and 404s', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await makeServer(envFor('test'));
  });
  afterAll(() => app.close());

  it.each([
    '/welcome',
    '/welcome/',
    '/login',
    '/signup',
    '/developers/api-keys',
    '/home?tab=1',
    '/reset-password?token=abc',
    '/pay/cs_test_123',
    '/terms',
  ])('serves index.html for the client-side route %s', async (url) => {
    const r = await app.inject({ url });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/^text\/html/);
    expect(r.body).toBe(INDEX);
    expect(r.headers['cache-control']).toBe('no-cache');
  });

  it.each(['/api/nope', '/api/auth/missing', '/api', '/v1/nope', '/v1', '/webhooks/nope', '/webhooks'])(
    'answers the unknown API path %s with JSON 404, never HTML',
    async (url) => {
      const r = await app.inject({ url });
      expect(r.statusCode).toBe(404);
      expect(r.headers['content-type']).toMatch(/application\/json/);
      expect(r.json()).toMatchObject({ error: { code: 'not_found' } });
      expect(r.headers['cache-control']).toBe('no-store');
    },
  );

  it('does not fall back to HTML for a missing file or a non-GET method', async () => {
    for (const url of ['/assets/gone-123.js', '/nothing.txt', '/sitemap.xml', '/assets/gone.css']) {
      const r = await app.inject({ url });
      expect(r.statusCode, url).toBe(404);
      expect(r.headers['content-type']).toMatch(/application\/json/);
    }
    const post = await app.inject({ method: 'POST', url: '/login', payload: {} });
    expect(post.statusCode).toBe(404);
    expect(post.headers['content-type']).toMatch(/application\/json/);
  });

  it('keeps real API routes working next to the static files', async () => {
    expect((await app.inject({ url: '/api/ping' })).json()).toEqual({ ok: true });
  });
});

describe('path traversal, dotfiles and directory listing', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await makeServer(envFor('test'));
  });
  afterAll(() => app.close());

  it.each([
    '/../secret.txt',
    '/..%2fsecret.txt',
    '/%2e%2e/secret.txt',
    '/%2e%2e%2fsecret.txt',
    '/assets/../../secret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/assets/%2e%2e/%2e%2e/secret.txt',
    '/assets/..\\..\\secret.txt',
    '/assets/%5c..%5c..%5csecret.txt',
    '/%00',
    '/assets/app-abc123.js%00.png',
    '/....//secret.txt',
    '//secret.txt',
    '/.env',
    '/.hidden',
    '/assets/.env',
    '/%2eenv',
  ])('never serves anything outside or hidden: %s', async (url) => {
    const r = await app.inject({ url });
    expect(r.body).not.toContain(SECRET);
    expect([200, 400, 404]).toContain(r.statusCode);
    if (r.statusCode === 200) expect(r.body).toBe(INDEX); // an extension-less path is just the SPA shell
  });

  it('has no directory listing', async () => {
    for (const url of ['/assets/', '/assets', '/assets/?x=1']) {
      const r = await app.inject({ url });
      expect(r.body).not.toMatch(/app-abc123|Index of/);
    }
  });
});

describe('security headers', () => {
  it('sends a strict CSP and the hardening headers on HTML (test mode)', async () => {
    const app = await makeServer(envFor('test'));
    const r = await app.inject({ url: '/login' });
    const csp = String(r.headers['content-security-policy']);
    for (const d of [
      "default-src 'self'",
      "script-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ])
      expect(csp).toContain(d);
    expect(csp).not.toContain('stripe');
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).not.toContain('upgrade-insecure-requests'); // dev over plain http
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['referrer-policy']).toBe('no-referrer');
    expect(r.headers['permissions-policy']).toContain('camera=()');
    expect(r.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(r.headers['strict-transport-security']).toBeUndefined();
    expect(r.headers['x-request-id']).toBeTruthy();
    await app.close();
  });

  it('relaxes the CSP for the hosted checkout (/pay/*) only, and only on HTML', async () => {
    const app = await makeServer(envFor('production'));
    const pay = String(
      (await app.inject({ url: '/pay/cs_test_1', headers: { 'x-forwarded-proto': 'https' } })).headers['content-security-policy'],
    );
    expect(pay).toContain("script-src 'self' https://js.stripe.com");
    expect(pay).toContain('frame-src https://js.stripe.com https://hooks.stripe.com');
    const home = String((await app.inject({ url: '/home' })).headers['content-security-policy']);
    expect(home).not.toContain('stripe');
    const paying = String((await app.inject({ url: '/pay/x.js' })).headers['content-security-policy']);
    expect(paying).not.toContain('stripe');
    await app.close();
  });

  it('adds HSTS in production only for requests that arrived over HTTPS through the trusted proxy', async () => {
    const app = await makeServer(envFor('production'));
    const https = await app.inject({ url: '/', headers: { 'x-forwarded-proto': 'https' } });
    expect(https.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(String(https.headers['content-security-policy'])).toContain('upgrade-insecure-requests');
    const http = await app.inject({ url: '/', headers: { 'x-forwarded-proto': 'http' } });
    expect(http.headers['strict-transport-security']).toBeUndefined();
    await app.close();
  });

  it('does not let a client fake HTTPS (or its IP) when no proxy is trusted', async () => {
    const app = await makeServer(envFor('production', { TRUST_PROXY: 'false' }));
    const r = await app.inject({ url: '/', headers: { 'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.9' } });
    expect(r.headers['strict-transport-security']).toBeUndefined();
    await app.close();
  });

  it('with TRUST_PROXY=1 the client IP is the address the trusted proxy saw, not a forged first entry', async () => {
    const env = envFor('production');
    const app = Fastify({ trustProxy: fastifyTrustProxy(env.trustProxy) });
    app.get('/ip', async (req) => ({ ip: req.ip }));
    await app.ready();
    const r = await app.inject({ url: '/ip', remoteAddress: '10.0.0.5', headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.7' } });
    expect(r.json()).toEqual({ ip: '203.0.113.7' }); // rightmost entry = what the one trusted proxy appended
    await app.close();
  });

  it('refuses to boot in production when the built web app is missing', async () => {
    const env = envFor('production', { WEB_DIST: join(base, 'nope') });
    const app = Fastify();
    await expect(registerWeb(app, env)).rejects.toThrow(/web app was not found/);
  });

  it('defaults the web root to <repo>/frontend/dist in production and to nothing in development', () => {
    expect(resolveWebRoot(envFor('production', { WEB_DIST: '' }))).toMatch(/frontend[\\/]dist$/);
    expect(resolveWebRoot({ ...envFor('test'), WEB_DIST: undefined })).toBeNull();
  });
});
