import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadEnv, parseDatabaseUrl } from '../src/config/env.js';
import { prodEnv } from './helpers.js';

const PW = randomBytes(18).toString('base64url');
const POOLER = (over = '') => `postgresql://cashew_app.abcdefghijklmnop:${PW}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres${over}`;
const base = () => ({
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  PASSWORD_PEPPER: randomBytes(48).toString('base64url'),
});
const prod = (over: Record<string, string | undefined>) => {
  const src: Record<string, string | undefined> = { ...base(), ...prodEnv(), DATABASE_URL: POOLER('?sslmode=require'), ...over };
  for (const k of Object.keys(src)) if (src[k] === undefined) delete src[k];
  return loadEnv(src as NodeJS.ProcessEnv);
};
const problem = (over: Record<string, string | undefined>) => {
  try {
    prod(over);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('expected loadEnv to refuse this configuration');
};

describe('DATABASE_URL', () => {
  it('is required, and an invalid value is refused without echoing it (it carries the password)', () => {
    expect(() => loadEnv({ ...base(), NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL/);
    let msg = '';
    try {
      loadEnv({ ...base(), NODE_ENV: 'test', DATABASE_URL: `mysql://u:${PW}@h/db` } as NodeJS.ProcessEnv);
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toMatch(/DATABASE_URL: must be a postgres/);
    expect(msg).not.toContain(PW);
  });

  it('parses the pieces of a pooler URL (user with the project reference, port, sslmode)', () => {
    expect(parseDatabaseUrl(POOLER('?sslmode=require'))).toEqual({
      user: 'cashew_app.abcdefghijklmnop',
      password: PW,
      host: 'aws-0-eu-central-1.pooler.supabase.com',
      port: '6543',
      database: 'postgres',
      sslmode: 'require',
    });
    expect(parseDatabaseUrl('postgres://u:p%40ss@h:5432/db')?.password).toBe('p@ss');
    expect(parseDatabaseUrl('http://nope/db')).toBeNull();
    expect(parseDatabaseUrl('postgres://u:p@h')).toBeNull(); // no database
  });

  it('accepts a local database in development and a TLS pooler URL as cashew_app in production', () => {
    expect(
      loadEnv({ ...base(), NODE_ENV: 'development', DATABASE_URL: 'postgresql://cashew_app:x@127.0.0.1:54329/cashew' } as NodeJS.ProcessEnv)
        .DATABASE_POOL_MAX,
    ).toBe(10);
    const e = prod({ DATABASE_POOL_MAX: '5', DATABASE_STATEMENT_TIMEOUT_MS: '8000' });
    expect([e.DATABASE_POOL_MAX, e.DATABASE_STATEMENT_TIMEOUT_MS]).toEqual([5, 8000]);
    expect(
      prod({ DATABASE_URL: POOLER('?sslmode=verify-full'), DATABASE_CA_CERT: '-----BEGIN CERTIFICATE-----' }).DATABASE_CA_CERT,
    ).toContain('BEGIN');
  });

  it('production refuses a URL without TLS, whatever the spelling', () => {
    for (const q of ['', '?sslmode=disable', '?sslmode=prefer', '?sslmode=allow', '?sslmode=no-verify'])
      expect(problem({ DATABASE_URL: POOLER(q) }), q).toMatch(/DATABASE_URL: must require TLS/);
  });

  it('production refuses the admin role and the Supabase service role: the server connects as cashew_app only', () => {
    for (const user of ['postgres', 'postgres.abcdefghijklmnop', 'service_role', 'supabase_admin', 'authenticator'])
      expect(
        problem({ DATABASE_URL: `postgresql://${user}:${PW}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require` }),
        user,
      ).toMatch(/least-privilege role cashew_app/);
    expect(prod({ DATABASE_URL: `postgresql://cashew_app:${PW}@db.internal.example:5432/cashew?sslmode=require` }).DATABASE_URL).toContain(
      'cashew_app',
    );
  });

  it('production refuses a placeholder password, the admin URL on the server, and the IPv6-only direct Supabase host on Render', () => {
    expect(
      problem({
        DATABASE_URL:
          'postgresql://cashew_app.abcdefghijklmnop:CHANGE-ME-password@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require',
      }),
    ).toMatch(/password looks like a placeholder/);
    expect(problem({ DATABASE_ADMIN_URL: `postgresql://postgres:${PW}@aws-0-eu-central-1.pooler.supabase.com:5432/postgres` })).toMatch(
      /DATABASE_ADMIN_URL: the admin connection/,
    );
    expect(
      problem({
        RENDER: 'true',
        DATABASE_URL: `postgresql://cashew_app:${PW}@db.abcdefghijklmnop.supabase.co:5432/postgres?sslmode=require`,
      }),
    ).toMatch(/pooler host/);
    for (const msg of [problem({ DATABASE_URL: POOLER('') })]) expect(msg).not.toContain(PW); // messages never contain the password
  });
});
