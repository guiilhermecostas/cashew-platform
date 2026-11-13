import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MailHealth, Mailer } from '../src/lib/mailer.js';
import { makeApp, type TestCtx } from './helpers.js';

const INDEX = '<!doctype html><html><body><div id="root"></div></body></html>';
let dist: string;
beforeAll(() => {
  dist = mkdtempSync(join(tmpdir(), 'cashew-ops-'));
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'index.html'), INDEX);
  writeFileSync(join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
});
afterAll(() => rmSync(dist, { recursive: true, force: true }));

const stubMailer = (state: MailHealth['state'] = 'ok') => {
  const calls = { start: 0, close: 0 };
  const mailer: Mailer = {
    send: async () => undefined,
    start: async () => void calls.start++,
    close: async () => void calls.close++,
    health: () => ({ driver: 'smtp', state, sent: 0, failed: 0, retried: 0, queued: 0 }),
  };
  return { mailer, calls };
};

describe('the full app: health, readiness, lifecycle and headers', () => {
  const apps: TestCtx[] = [];
  afterAll(async () => {
    for (const a of apps) await a.app.close();
  });
  const make = async (extra: Record<string, string> = {}, mailer?: Mailer) => {
    const t = await makeApp(extra, mailer ? { mailer } : {});
    apps.push(t);
    return t;
  };

  it('/healthz and /readyz answer on the real database, unauthenticated and uncached', async () => {
    const { app } = await make();
    const h = await app.inject({ url: '/healthz' });
    expect(h.statusCode).toBe(200);
    const r = await app.inject({ url: '/readyz' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: 'ok', checks: { database: 'ok', mail: 'ok', migrations: 'ok' } });
    for (const res of [h, r]) {
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  it('/readyz is 503 while the mail transport is failing, 200 once it works', async () => {
    const { app } = await make({}, stubMailer('failing').mailer);
    expect((await app.inject({ url: '/readyz' })).statusCode).toBe(503);
    const ok = await make({}, stubMailer('ok').mailer);
    expect((await ok.app.inject({ url: '/readyz' })).statusCode).toBe(200);
  });

  it('starts the mailer once the server is ready and closes it on shutdown', async () => {
    const { mailer, calls } = stubMailer();
    const t = await makeApp({}, { mailer });
    await t.app.ready();
    expect(calls.start).toBe(1);
    await t.app.close();
    expect(calls.close).toBe(1);
  });

  it('echoes a well-formed X-Request-Id and replaces a malformed one (no log forging)', async () => {
    const { app } = await make();
    const good = await app.inject({ url: '/api/health', headers: { 'x-request-id': 'render-req-0123456789' } });
    expect(good.headers['x-request-id']).toBe('render-req-0123456789');
    const bad = await app.inject({ url: '/api/health', headers: { 'x-request-id': '{"level":60,"msg":"forged"}' } });
    expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f]{16}$/);
    const none = await app.inject({ url: '/api/health' });
    expect(none.headers['x-request-id']).toMatch(/^[0-9a-f]{16}$/);
  });

  it('the request id also reaches the error body of API failures', async () => {
    const { app } = await make();
    const r = await app.inject({ url: '/api/nope', headers: { 'x-request-id': 'trace-me-0123456789' } });
    expect(r.statusCode).toBe(404);
    expect(r.json().error.requestId).toBe('trace-me-0123456789');
  });

  it('API responses carry the hardening headers and no-store', async () => {
    const { app } = await make();
    const r = await app.inject({ url: '/api/health' });
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(String(r.headers['content-security-policy'])).toContain("default-src 'self'");
  });

  it('serves the web app next to the API when WEB_DIST is set, and the API keeps working', async () => {
    const { app } = await make({ WEB_DIST: dist });
    const page = await app.inject({ url: '/signup' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toBe(INDEX);
    expect(page.headers['cache-control']).toBe('no-cache');
    const asset = await app.inject({ url: '/assets/app-abc123.js' });
    expect(asset.headers['cache-control']).toContain('immutable');
    expect((await app.inject({ url: '/api/health' })).json()).toEqual({ status: 'ok' });
    const nope = await app.inject({ url: '/api/not-a-route' });
    expect(nope.statusCode).toBe(404);
    expect(nope.headers['content-type']).toMatch(/json/);
    expect((await app.inject({ method: 'POST', url: '/v1/not-a-route', payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ url: '/readyz' })).statusCode).toBe(200);
  });

  it('without WEB_DIST (development) unknown paths are a JSON 404', async () => {
    const { app } = await make();
    const r = await app.inject({ url: '/login' });
    expect(r.statusCode).toBe(404);
    expect(r.json().error.code).toBe('not_found');
  });

  it('a session cookie request to the web app does not get the cookie rewritten (static files never touch sessions)', async () => {
    const { app } = await make({ WEB_DIST: dist });
    const r = await app.inject({ url: '/', headers: { cookie: 'cw_sid=whatever' } });
    expect(r.headers['set-cookie']).toBeUndefined();
  });
});
