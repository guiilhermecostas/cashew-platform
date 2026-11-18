import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fastifyTrustProxy, loadEnv } from '../src/config/env.js';
import { registerSecurityHeaders } from '../src/plugins/security-headers.js';
import { registerWeb } from '../src/plugins/web.js';

/**
 * The public documentation page (`/docs`, with `?tab=example&checkout=…` and `?doc=<topic>#<section>`) is a route of the web app: the server must answer it with the app
 * shell, like every other client-side route, so a shared link opens for someone who is not signed in. (The page itself makes no API call: see the frontend tests.)
 */
const INDEX = '<!doctype html><html><head><title>Cash.ew</title></head><body><div id="root"></div></body></html>';

let base: string;
let app: FastifyInstance;

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'cashew-web-docs-'));
  const dist = join(base, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), INDEX);
  const env = loadEnv({
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    PASSWORD_PEPPER: randomBytes(48).toString('base64url'),
    DATABASE_URL: `postgresql://cashew_app.abcdefghijklmnop:${randomBytes(12).toString('base64url')}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require`,
    WEB_DIST: dist,
    NODE_ENV: 'test',
  } as NodeJS.ProcessEnv);
  app = Fastify({ trustProxy: fastifyTrustProxy(env.trustProxy) });
  await registerSecurityHeaders(app, env);
  await registerWeb(app, env);
  await app.ready();
});
afterAll(async () => {
  await app.close();
  rmSync(base, { recursive: true, force: true });
});

describe('public documentation route', () => {
  it.each([
    '/docs',
    '/docs/',
    '/docs?tab=example',
    '/docs?tab=example&checkout=mbway',
    '/docs?doc=create-payment',
    '/docs?doc=errors#codes',
  ])('serves the app shell at %s without a session, revalidated and not indexed away', async (url) => {
    const r = await app.inject({ url });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/^text\/html/);
    expect(r.headers['cache-control']).toBe('no-cache');
    expect(r.headers['x-robots-tag']).toBeUndefined(); // the public documentation may be indexed
    expect(r.body).toBe(INDEX);
  });

  it('answers it with the same security headers as the rest of the app', async () => {
    const docs = await app.inject({ url: '/docs' });
    const root = await app.inject({ url: '/' });
    expect(docs.headers['content-security-policy']).toBeTruthy();
    expect(docs.headers['content-security-policy']).toBe(root.headers['content-security-policy']);
    expect(docs.headers['x-content-type-options']).toBe('nosniff');
  });

  it('keeps unknown files and API paths as real 404s, never the shell', async () => {
    for (const url of ['/docs/missing.js', '/api/docs', '/v1/docs']) {
      const r = await app.inject({ url });
      expect(r.statusCode, url).toBe(404);
      expect(r.body, url).not.toContain('<div id="root">');
    }
  });
});

describe('landing page route', () => {
  it.each(['/welcome', '/welcome/'])(
    'serves the app shell at %s without a session, revalidated and open to search engines',
    async (url) => {
      const r = await app.inject({ url });
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toMatch(/^text\/html/);
      expect(r.headers['cache-control']).toBe('no-cache');
      expect(r.headers['x-robots-tag']).toBeUndefined();
      expect(r.body).toBe(INDEX);
    },
  );

  it('answers it with the strict security headers of the app (nothing from outside, fonts and scripts from its own origin)', async () => {
    const welcome = await app.inject({ url: '/welcome' });
    const root = await app.inject({ url: '/' });
    const csp = String(welcome.headers['content-security-policy']);
    expect(csp).toBe(root.headers['content-security-policy']);
    expect(csp).toContain("font-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/https?:/);
    expect(welcome.headers['permissions-policy']).toContain('camera=()');
  });
});
