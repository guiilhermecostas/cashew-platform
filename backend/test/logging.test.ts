import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { buildLoggerOptions } from '../src/lib/logger.js';
import { describeError, redactUrl } from '../src/lib/redact.js';
import { installLifecycle } from '../src/lib/lifecycle.js';

const env = loadEnv({
  NODE_ENV: 'production',
  HOST: '0.0.0.0',
  APP_ORIGIN: 'https://pay.example.test',
  TRUST_PROXY: '1',
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  PASSWORD_PEPPER: randomBytes(48).toString('base64url'),
  DATABASE_URL: `postgresql://cashew_app.abcdefghijklmnop:${randomBytes(12).toString('base64url')}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require`,
  MAIL_DRIVER: 'smtp',
  SMTP_HOST: 'smtp.provider.test',
  MAIL_FROM: 'no-reply@pay.example.test',
  WEB_DIST: '/tmp',
} as NodeJS.ProcessEnv);

const sink = () => {
  const lines: string[] = [];
  return { lines, stream: { write: (c: string) => void lines.push(c) } };
};

describe('redactUrl', () => {
  it.each([
    ['/reset-password?token=abc123', '/reset-password?token=[redacted]'],
    ['/verify-email?token=abc&x=1', '/verify-email?token=[redacted]&x=[redacted]'],
    ['/api/payments?q=jane@example.com&limit=20', '/api/payments?q=[redacted]&limit=20'],
    ['/api/payments?limit=20&mode=live&status=succeeded', '/api/payments?limit=20&mode=live&status=succeeded'],
    ['/login?code=482913#frag', '/login?code=[redacted]'],
    ['/plain', '/plain'],
    ['/trailing?', '/trailing'],
    ['/flag?token', '/flag?token'],
  ])('%s', (input, out) => expect(redactUrl(input)).toBe(out));
});

describe('describeError', () => {
  it('removes connection-string credentials and e-mail addresses, keeps name/code/shape', () => {
    const err = Object.assign(
      new Error('connect failed postgresql://cashew_app:hunter2@db.example.test:5432/postgres for jane.doe@example.com'),
      { code: 'ECONNREFUSED' },
    );
    const d = describeError(err);
    expect(JSON.stringify(d)).not.toMatch(/hunter2|jane\.doe/);
    expect(d).toMatchObject({ name: 'Error', code: 'ECONNREFUSED' });
    expect(d.message).toContain('connect failed');
  });
  it('accepts non-errors', () => {
    expect(describeError('boom').message).toBe('boom');
  });
});

describe('request and application logging', () => {
  it('never writes cookies, authorization, CSRF tokens, token/code query values, bodies or credentials', async () => {
    const { lines, stream } = sink();
    const app = Fastify({ logger: buildLoggerOptions(env, stream), trustProxy: false });
    app.post('/api/auth/login', async (req) => {
      req.log.info(
        { body: { email: 'a@example.com', password: 'Sup3r-secret-pw' }, token: 'tok_abcdef', apiKey: 'sk_live_abcdef012345' },
        'login attempt',
      );
      req.log.info({ ctx: { password: 'nested-pass', otp: '123456', iban: 'DE89370400440532013000' } }, 'nested');
      req.log.error(
        { err: new Error('db down postgresql://cashew_app:hunter2@db.example.test/postgres for victim@example.com') },
        'failed',
      );
      return { ok: true };
    });
    app.get('/reset-password', async () => 'html');
    await app.ready();
    await app.inject({
      method: 'POST',
      url: '/api/auth/login?code=482913',
      headers: {
        cookie: '__Host-cw_sid=SESSIONTOKEN',
        authorization: 'Bearer sk_live_SECRETKEY',
        'x-csrf-token': 'CSRFVALUE',
        'stripe-signature': 't=1,v1=SIG',
      },
      payload: { email: 'a@example.com', password: 'Sup3r-secret-pw' },
    });
    await app.inject({ url: '/reset-password?token=RESETTOKEN123' });
    await app.close();

    const all = lines.join('');
    for (const secret of [
      'SESSIONTOKEN',
      'SECRETKEY',
      'CSRFVALUE',
      'v1=SIG',
      'Sup3r-secret-pw',
      'tok_abcdef',
      'sk_live_abcdef012345',
      'nested-pass',
      '123456',
      'DE89370400440532013000',
      'hunter2',
      'victim@example.com',
      'RESETTOKEN123',
      '482913',
    ])
      expect(all, `log must not contain ${secret}`).not.toContain(secret);
    // ...yet the lines stay useful: request id, method, path, status, client address
    expect(all).toContain('/reset-password?token=[redacted]');
    expect(all).toContain('/api/auth/login?code=[redacted]');
    expect(all).toMatch(/"reqId":"[^"]+"/);
    expect(all).toMatch(/"statusCode":200/);
    expect(all).toContain('[redacted]');
  });
});

describe('installLifecycle', () => {
  it('drains and exits 0 on SIGTERM, exits 1 on an unhandled rejection after logging safely', async () => {
    const { lines, stream } = sink();
    const app = Fastify({ logger: buildLoggerOptions(env, stream) });
    await app.ready();
    const exits: number[] = [];
    const before = {
      term: process.listeners('SIGTERM'),
      rej: process.listeners('unhandledRejection'),
      exc: process.listeners('uncaughtException'),
      int: process.listeners('SIGINT'),
    };
    installLifecycle(app, { exit: (c) => void exits.push(c), drainMs: 2000 });
    const added = <T extends (...a: never[]) => void>(now: T[], was: T[]) => now.filter((l) => !was.includes(l));
    try {
      const rej = added(process.listeners('unhandledRejection'), before.rej)[0]!;
      rej(Object.assign(new Error('boom postgresql://u:hunter2@h/db'), { code: 'X' }), Promise.resolve());
      await new Promise((r) => setTimeout(r, 250));
      expect(exits).toContain(1);
      expect(lines.join('')).not.toContain('hunter2');
      expect(lines.join('')).toContain('fatal error');
      exits.length = 0;
      process.exitCode = 0;

      const term = added(process.listeners('SIGTERM'), before.term)[0]!;
      term('SIGTERM');
      await new Promise((r) => setTimeout(r, 250));
      expect(exits).toEqual([0]);
    } finally {
      for (const [ev, was] of [
        ['SIGTERM', before.term],
        ['SIGINT', before.int],
        ['unhandledRejection', before.rej],
        ['uncaughtException', before.exc],
      ] as const)
        for (const l of process.listeners(ev as 'SIGTERM')) if (!(was as unknown[]).includes(l)) process.off(ev as 'SIGTERM', l);
      process.exitCode = 0;
    }
  });
});
