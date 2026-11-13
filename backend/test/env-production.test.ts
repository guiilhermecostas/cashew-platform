import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadEnv, parseTrustProxy } from '../src/config/env.js';
import { ConsoleMailer } from '../src/lib/mailer.js';

const DB_PASSWORD = randomBytes(18).toString('base64url');
const SMTP_PASSWORD = randomBytes(18).toString('base64url');

/** A valid production configuration. Every secret is random per run (and never printed). */
const prod = (): Record<string, string> => ({
  NODE_ENV: 'production',
  HOST: '0.0.0.0',
  APP_ORIGIN: 'https://pay.example.test',
  TRUST_PROXY: '1',
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  PASSWORD_PEPPER: randomBytes(48).toString('base64url'),
  DATABASE_URL: `postgresql://cashew_app.abcdefghijklmnop:${DB_PASSWORD}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require`,
  MAIL_DRIVER: 'smtp',
  SMTP_HOST: 'smtp.provider.test',
  SMTP_PORT: '587',
  SMTP_USER: 'apikey',
  SMTP_PASS: SMTP_PASSWORD,
  MAIL_FROM: 'Cash.ew <no-reply@pay.example.test>',
});
const load = (over: Record<string, string | undefined> = {}) => {
  const src: Record<string, string | undefined> = { ...prod(), ...over };
  for (const k of Object.keys(src)) if (src[k] === undefined) delete src[k];
  return loadEnv(src as NodeJS.ProcessEnv);
};
const errorOf = (over: Record<string, string | undefined>) => {
  try {
    load(over);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('expected loadEnv to refuse this configuration');
};

describe('production environment validation', () => {
  it('accepts a complete production configuration', () => {
    const env = load();
    expect(env.isProd).toBe(true);
    expect(env.cookieSecure).toBe(true);
    expect(env.trustProxy).toBe(1);
    expect(env.smtp).toMatchObject({
      host: 'smtp.provider.test',
      port: 587,
      secure: false,
      from: { name: 'Cash.ew', address: 'no-reply@pay.example.test' },
    });
  });

  it.each([
    ['APP_ORIGIN', { APP_ORIGIN: 'http://pay.example.test' }],
    ['APP_ORIGIN', { APP_ORIGIN: 'https://pay.example.test/app' }],
    ['COOKIE_SECURE', { COOKIE_SECURE: 'false' }],
    ['TRUST_PROXY', { TRUST_PROXY: undefined }],
    ['TRUST_PROXY', { TRUST_PROXY: 'maybe' }],
    ['MAIL_DRIVER', { MAIL_DRIVER: 'console' }],
    ['MAIL_DRIVER', { MAIL_DRIVER: undefined }],
    ['SMTP_HOST', { SMTP_HOST: undefined }],
    ['MAIL_FROM', { MAIL_FROM: undefined }],
    ['MAIL_FROM', { MAIL_FROM: 'not a mailbox' }],
    ['MAIL_FROM', { MAIL_FROM: 'Cash.ew <no-reply@pay.example.test>\r\nBcc: evil@example.com' }],
    ['SMTP_PASS', { SMTP_USER: 'apikey', SMTP_PASS: undefined }],
    ['KYC_AUTO_APPROVE', { KYC_AUTO_APPROVE: 'true' }],
    ['WEBHOOK_ALLOW_PRIVATE_TARGETS', { WEBHOOK_ALLOW_PRIVATE_TARGETS: 'true' }],
    ['ENCRYPTION_KEY', { ENCRYPTION_KEY: Buffer.alloc(32, 'a').toString('base64') }],
    ['PASSWORD_PEPPER', { PASSWORD_PEPPER: 'change-me-change-me-change-me-change-me' }],
    ['DATABASE_URL', { DATABASE_URL: undefined }],
  ])('refuses a bad %s', (name, over) => {
    expect(errorOf(over)).toContain(name);
  });

  it('lists ALL problems at once, never a value', () => {
    const msg = errorOf({
      APP_ORIGIN: 'http://insecure.example.test',
      TRUST_PROXY: undefined,
      MAIL_DRIVER: 'console',
      KYC_AUTO_APPROVE: 'true',
      COOKIE_SECURE: 'false',
      SMTP_PASS: 'change-me-this-is-a-placeholder-password',
    });
    for (const v of ['APP_ORIGIN', 'TRUST_PROXY', 'MAIL_DRIVER', 'KYC_AUTO_APPROVE', 'COOKIE_SECURE', 'SMTP_PASS'])
      expect(msg).toContain(v);
    expect(msg).not.toContain('insecure.example.test');
    expect(msg).not.toContain('change-me-this-is-a-placeholder-password');
    expect(msg).not.toContain(DB_PASSWORD);
    expect(msg).not.toContain(SMTP_PASSWORD);
  });

  it('refuses the console mailer in production even if constructed directly', () => {
    const env = load();
    expect(() => new ConsoleMailer({} as never, env, { info: () => undefined })).toThrow(/production/);
  });

  it('only requires the SMTP variables when MAIL_DRIVER=smtp (development keeps the console mailer)', () => {
    const env = loadEnv({
      NODE_ENV: 'development',
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      PASSWORD_PEPPER: randomBytes(32).toString('base64url'),
      DATABASE_URL: prod().DATABASE_URL!,
    } as NodeJS.ProcessEnv);
    expect(env.MAIL_DRIVER).toBe('console');
    expect(env.smtp).toBeUndefined();
    expect(env.trustProxy).toBe(false);
  });

  it('defaults the SMTP port to 587 and supports implicit TLS', () => {
    expect(load({ SMTP_PORT: undefined }).smtp?.port).toBe(587);
    expect(load({ SMTP_PORT: '465', SMTP_SECURE: 'true' }).smtp).toMatchObject({ port: 465, secure: true });
  });
});

describe('parseTrustProxy', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['false', false],
    ['0', false],
    ['true', true],
    ['1', 1],
    ['2', 2],
    ['10.0.0.0/8', ['10.0.0.0/8']],
    ['10.0.0.0/8, 172.16.0.0/12,::1', ['10.0.0.0/8', '172.16.0.0/12', '::1']],
  ])('%j -> %j', (raw, expected) => {
    expect(parseTrustProxy(raw)).toEqual(expected);
  });
  it.each(['maybe', '11', '-1', '1.5', '10.0.0.0/33', '10.0.0.0/8/8', 'example.com', '10.0.0.0/8,'])('rejects %j', (raw) => {
    expect(parseTrustProxy(raw)).toBeNull();
  });
});
