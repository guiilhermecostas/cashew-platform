import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { afterEach, describe, expect, it } from 'vitest';
import type { Ctx } from '../src/lib/context.js';
import type { MailHealth, Mailer } from '../src/lib/mailer.js';
import { migrations } from '../src/db/migrations/index.js';
import { healthRoutes } from '../src/plugins/health.js';
import { registerSecurityHeaders } from '../src/plugins/security-headers.js';
import { loadEnv } from '../src/config/env.js';
import { randomBytes } from 'node:crypto';

const mail = (state: MailHealth['state']): Mailer => ({
  send: async () => undefined,
  health: () => ({ driver: 'smtp', state, sent: 0, failed: 0, retried: 0, queued: 0 }),
});

interface Opts {
  db?: 'ok' | 'down' | 'hang';
  applied?: string[];
  mailer?: Mailer;
}
const ctxFor = (o: Opts): Ctx => {
  const applied = o.applied ?? migrations.map((m) => m.id);
  return {
    db: {
      one: async () => {
        if (o.db === 'down') throw new Error('connect ECONNREFUSED db.internal.example:5432 password=hunter2');
        if (o.db === 'hang') return new Promise(() => undefined);
        return { ok: 1 };
      },
      all: async () => applied.map((id) => ({ id })),
    },
    mailer: o.mailer ?? mail('ok'),
  } as unknown as Ctx;
};

const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});
async function server(o: Opts, withLimit = false): Promise<{ app: FastifyInstance; logs: unknown[] }> {
  const logs: unknown[] = [];
  const app = Fastify();
  const env = loadEnv({
    NODE_ENV: 'test',
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    PASSWORD_PEPPER: randomBytes(32).toString('base64url'),
    DATABASE_URL: 'postgresql://cashew_app:x-y-z-0123456789@localhost:5432/postgres',
  } as NodeJS.ProcessEnv);
  await registerSecurityHeaders(app, env);
  if (withLimit) await app.register(rateLimit, { global: true, max: 2, timeWindow: '1 minute' });
  app.log.warn = ((obj: unknown) => logs.push(obj)) as never;
  await app.register(healthRoutes, { ctx: ctxFor(o) });
  await app.ready();
  apps.push(app);
  return { app, logs };
}

describe('GET /healthz', () => {
  it('is a constant 200 that touches no dependency (even a dead database)', async () => {
    const { app } = await server({ db: 'down', mailer: mail('failing') });
    const r = await app.inject({ url: '/healthz' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: 'ok' });
    expect(r.headers['cache-control']).toBe('no-store');
  });
  it('supports HEAD', async () => {
    const { app } = await server({});
    expect((await app.inject({ method: 'HEAD', url: '/healthz' })).statusCode).toBe(200);
  });
});

describe('GET /readyz', () => {
  it('is 200 with every check ok', async () => {
    const { app } = await server({});
    const r = await app.inject({ url: '/readyz' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: 'ok', checks: { database: 'ok', mail: 'ok', migrations: 'ok' } });
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('is 503 when the database does not answer, and says nothing about why', async () => {
    const { app, logs } = await server({ db: 'down' });
    const r = await app.inject({ url: '/readyz' });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ status: 'unavailable', checks: { database: 'fail', mail: 'ok', migrations: 'fail' } });
    expect(r.body).not.toMatch(/ECONNREFUSED|hunter2|internal|5432|password/i);
    expect(JSON.stringify(logs)).not.toMatch(/hunter2|password|ECONNREFUSED/); // not even in the log: only a reason class
  });

  it('is 503 (not a hang) when the database call times out', async () => {
    const { app } = await server({ db: 'hang' });
    const t0 = Date.now();
    const r = await app.inject({ url: '/readyz' });
    expect(r.statusCode).toBe(503);
    expect(r.json().checks.database).toBe('fail');
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('is 503 while migrations are pending', async () => {
    const { app } = await server({ applied: migrations.slice(0, -1).map((m) => m.id) });
    const r = await app.inject({ url: '/readyz' });
    expect(r.statusCode).toBe(503);
    expect(r.json().checks).toEqual({ database: 'ok', mail: 'ok', migrations: 'pending' });
  });

  it('is 503 while the mail transport has not worked since boot', async () => {
    const { app } = await server({ mailer: mail('failing') });
    const r = await app.inject({ url: '/readyz' });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ status: 'unavailable', checks: { database: 'ok', mail: 'failing', migrations: 'ok' } });
  });

  it('stays 200 (degraded) when mail trouble starts after it had worked: a provider outage must not make the platform restart the service', async () => {
    const { app } = await server({ mailer: mail('degraded') });
    const r = await app.inject({ url: '/readyz' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: 'degraded', checks: { database: 'ok', mail: 'degraded', migrations: 'ok' } });
  });

  it('leaks nothing beyond fixed words', async () => {
    const { app } = await server({});
    const body = (await app.inject({ url: '/readyz' })).body;
    expect(Object.keys(JSON.parse(body))).toEqual(['status', 'checks']);
    expect(body).not.toMatch(/version|host|node|postgres|smtp|\d+\.\d+/i);
  });
});

describe('not rate limited', () => {
  it('answers monitors as often as they ask', async () => {
    const { app } = await server({}, true);
    for (let i = 0; i < 10; i++) {
      expect((await app.inject({ url: '/healthz' })).statusCode).toBe(200);
      expect((await app.inject({ url: '/readyz' })).statusCode).toBe(200);
    }
  });
});
