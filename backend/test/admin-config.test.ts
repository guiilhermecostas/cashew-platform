import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authenticator } from 'otplib';
import { loadEnv } from '../src/config/env.js';
import { migrations } from '../src/db/migrations/index.js';
import { createStaff, resetStaff } from '../src/modules/admin/provision.js';
import { verifyPassword } from '../src/lib/password.js';
import { Client, ORIGIN, makeApp, prodEnv, type TestCtx } from './helpers.js';
import { appUrl } from './support/pg.js';
import { staffLogin, makeStaff } from './admin-helpers.js';

const backend = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let t: TestCtx;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.app.close();
});

describe('ADMIN_ALLOWED_IPS in the environment', () => {
  const load = (v: string | undefined) =>
    loadEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      PASSWORD_PEPPER: randomBytes(32).toString('base64url'),
      ...(v === undefined ? {} : { ADMIN_ALLOWED_IPS: v }),
    } as NodeJS.ProcessEnv);

  it('is optional, empty counts as unset, and a valid list is kept', () => {
    expect(load(undefined).adminAllowedIps).toEqual([]);
    expect(load('').adminAllowedIps).toEqual([]);
    expect(load('203.0.113.7, 10.0.0.0/8').adminAllowedIps).toEqual(['203.0.113.7', '10.0.0.0/8']);
  });

  it('refuses garbage with a message that does not echo the value', () => {
    for (const bad of ['everyone', '1.2.3.4/99', '1.2.3.4;rm -rf']) {
      let msg = '';
      try {
        load(bad);
      } catch (e) {
        msg = (e as Error).message;
      }
      expect(msg, bad).toContain('ADMIN_ALLOWED_IPS');
      expect(msg).not.toContain(bad);
    }
  });

  it('is accepted in a production configuration', () => {
    const env = loadEnv({
      ...prodEnv(),
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      PASSWORD_PEPPER: randomBytes(48).toString('base64url'),
      ADMIN_ALLOWED_IPS: '203.0.113.0/24',
    } as NodeJS.ProcessEnv);
    expect(env.adminAllowedIps).toEqual(['203.0.113.0/24']);
  });
});

describe('migration 0002_admin_console', () => {
  it('is registered after the baseline, and is idempotent (every statement can run twice)', async () => {
    expect(migrations.slice(0, 2).map((m) => m.id)).toEqual(['0001_init', '0002_admin_console']); // later migrations (0003...) come after it
    await t.admin.script(migrations[1]!.sql);
    await t.admin.script(migrations[1]!.sql);
  });

  it('creates the staff tables with Row Level Security and the review column and indexes', async () => {
    for (const tbl of ['staff_users', 'staff_sessions', 'staff_login_challenges'])
      expect((await t.admin.one<{ r: boolean }>('SELECT relrowsecurity AS r FROM pg_class WHERE relname = ?', tbl))!.r, tbl).toBe(true);
    expect(
      await t.admin.one("SELECT 1 FROM information_schema.columns WHERE table_name = 'accounts' AND column_name = 'kyc_reviewed_by'"),
    ).toBeTruthy();
    const idx = (await t.admin.all<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'")).map(
      (r) => r.indexname,
    );
    for (const i of [
      'uq_staff_email_lower',
      'idx_payments_mode_created',
      'idx_accounts_created',
      'idx_audit_type',
      'idx_audit_account',
      'idx_bank_status_created',
    ])
      expect(idx, i).toContain(i);
  });

  it('staff e-mail addresses are unique ignoring case; the role is constrained; the authenticator secret is mandatory', async () => {
    const a = await makeStaff(t, 'support', { email: 'Mixed.Case@Example.com' });
    await expect(createStaff(t.app.ctx, { email: 'mixed.case@example.COM', name: 'Dup', role: 'admin' })).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      t.admin.run(
        "INSERT INTO staff_users (id, email, name, role, password_hash, password_changed_at, mfa_secret_enc, created_at) VALUES ('x','x@y.z','n','root','h','n','m','n')",
      ),
    ).rejects.toThrow(/check constraint/i);
    await expect(
      t.admin.run(
        "INSERT INTO staff_users (id, email, name, role, password_hash, password_changed_at, created_at) VALUES ('y','y@y.z','n','admin','h','n','n')",
      ),
    ).rejects.toThrow(/null value|not-null/i);
    expect(a.id).toBeTruthy();
  });

  it('the application role cannot delete staff, and the Data API roles see nothing', async () => {
    await expect(t.db.run("DELETE FROM staff_users WHERE id = 'nobody'")).rejects.toThrow(/permission denied/);
    for (const role of ['anon', 'authenticated', 'service_role'])
      for (const tbl of ['staff_users', 'staff_sessions', 'staff_login_challenges'])
        expect((await t.admin.one<{ h: boolean }>("SELECT has_table_privilege(?, ?, 'SELECT') AS h", role, tbl))!.h, `${role} ${tbl}`).toBe(
          false,
        );
  });
});

describe('creating and resetting staff', () => {
  it('createStaff: a strong one-time password, an encrypted authenticator secret, a hashed password, must change, audited without secrets', async () => {
    const c = await createStaff(t.app.ctx, { email: ' New.Person@Example.com ', name: '  Nina Person ', role: 'reviewer' });
    expect(c.email).toBe('new.person@example.com');
    expect(c.temporaryPassword.length).toBeGreaterThanOrEqual(24);
    expect(c.otpauthUri).toMatch(/^otpauth:\/\/totp\/.*issuer=Cash\.ew(%20|\+)Staff/);
    expect(c.otpauthUri).toContain(c.totpSecret);
    const row = (await t.db.one<{
      password_hash: string;
      mfa_secret_enc: string;
      must_change_password: number;
      name: string;
      role: string;
      created_by: string;
    }>('SELECT * FROM staff_users WHERE id = ?', c.id))!;
    expect(row).toMatchObject({ must_change_password: 1, name: 'Nina Person', role: 'reviewer', created_by: 'cli' });
    expect(row.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(row.mfa_secret_enc).not.toContain(c.totpSecret);
    expect(await verifyPassword(t.env.PASSWORD_PEPPER, row.password_hash, c.temporaryPassword)).toBe(true);
    const trail = JSON.stringify(await t.db.all("SELECT type, meta FROM audit_log WHERE type = 'admin.staff.created'"));
    expect(trail).toContain(c.id);
    expect(trail).not.toContain(c.temporaryPassword);
    expect(trail).not.toContain(c.totpSecret);
    expect(trail).not.toContain('@');
    // two temporary passwords are never the same
    const d = await createStaff(t.app.ctx, { email: 'other.person@example.com', name: 'Other', role: 'support' });
    expect(d.temporaryPassword).not.toBe(c.temporaryPassword);
    expect(d.totpSecret).not.toBe(c.totpSecret);
  });

  it('refuses bad input (role, e-mail, name) without creating anything', async () => {
    const before = Number((await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM staff_users'))!.n);
    for (const bad of [
      { email: 'a@b.co', name: 'N', role: 'owner' },
      { email: 'not-an-email', name: 'N', role: 'admin' },
      { email: 'a@b.co', name: '', role: 'admin' },
      { email: 'a@b.co', name: 'bad\u0000name', role: 'admin' },
      { email: 'a@b.co', name: 'N'.repeat(81), role: 'admin' },
    ])
      await expect(createStaff(t.app.ctx, bad), JSON.stringify(bad)).rejects.toMatchObject({ status: 400 });
    expect(Number((await t.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM staff_users'))!.n)).toBe(before);
  });

  it('a freshly created member can sign in with the printed values and must replace the password before anything else', async () => {
    const c = await createStaff(t.app.ctx, { email: 'first.admin@example.com', name: 'First Admin', role: 'admin' });
    const client = new Client(t.app);
    const l = await client.post('/api/admin/auth/login', { email: c.email, password: c.temporaryPassword });
    expect(l.status).toBe(200);
    const m = await client.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: authenticator.generate(c.totpSecret) });
    expect(m.status).toBe(200);
    expect(m.body.mustChangePassword).toBe(true);
    expect((await client.get('/api/admin/overview')).body.error.code).toBe('password_change_required');
  });

  it('resetStaff: a new password and a new authenticator key; the old ones, the sessions and the challenges are dead', async () => {
    const s = await makeStaff(t, 'admin');
    const { c } = await staffLogin(t, s);
    const fresh = await resetStaff(t.app.ctx, s.email.toUpperCase());
    expect(fresh.id).toBe(s.id);
    expect(fresh.totpSecret).not.toBe(s.secret);
    expect((await c.get('/api/admin/auth/session')).status).toBe(401);
    expect((await new Client(t.app).post('/api/admin/auth/login', { email: s.email, password: s.password })).status).toBe(401);
    const n = new Client(t.app);
    const l = await n.post('/api/admin/auth/login', { email: s.email, password: fresh.temporaryPassword });
    expect(l.status).toBe(200);
    expect((await n.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: authenticator.generate(s.secret) })).status).toBe(
      401,
    ); // the old key
    expect(
      (await n.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: authenticator.generate(fresh.totpSecret) })).status,
    ).toBe(200);
    expect(await t.db.one("SELECT 1 FROM audit_log WHERE type = 'admin.staff.reset'")).toBeTruthy();
    await expect(resetStaff(t.app.ctx, 'ghost@example.com')).rejects.toMatchObject({ status: 404 });
  });
});

describe('the command line (admin:create / admin:reset)', () => {
  const run = (script: string, args: string[], env: Record<string, string>) =>
    spawnSync(process.execPath, ['--import', 'tsx', `src/scripts/${script}.ts`, ...args], {
      cwd: backend,
      encoding: 'utf8',
      timeout: 60_000,
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env },
    });
  const envFor = () => ({
    DATABASE_URL: appUrl(t.database.name),
    ENCRYPTION_KEY: t.database.secrets!.ENCRYPTION_KEY,
    PASSWORD_PEPPER: t.database.secrets!.PASSWORD_PEPPER,
    NODE_ENV: 'test',
  });

  it('prints the one-time credentials; they work; a second run with the same e-mail is refused; nothing secret is left in the output of the failure', () => {
    const r = run('admin-create', ['--email', 'cli.admin@example.com', '--name', 'Cli Admin', '--role', 'admin'], envFor());
    expect(r.status, r.stderr).toBe(0);
    const password = /Temporary password : (\S+)/.exec(r.stdout)?.[1];
    const key = /Authenticator key {2}: (\S+)/.exec(r.stdout)?.[1];
    expect(password && password.length >= 24).toBe(true);
    expect(key).toMatch(/^[A-Z2-7]{20,}$/);
    expect(r.stdout).toContain('otpauth://totp/');
    expect(r.stdout).toContain('ONCE');

    const dup = run('admin-create', ['--email', 'CLI.ADMIN@example.com', '--name', 'Again', '--role', 'admin'], envFor());
    expect(dup.status).toBe(1);
    expect(dup.stderr).toMatch(/already exists/);
    expect(dup.stdout + dup.stderr).not.toContain(password!);
  });

  it('the credentials of the CLI sign in on the server of the same database', async () => {
    const r = run('admin-create', ['--email', 'cli.reviewer@example.com', '--name', 'Cli Reviewer', '--role', 'reviewer'], envFor());
    expect(r.status, r.stderr).toBe(0);
    const password = /Temporary password : (\S+)/.exec(r.stdout)![1]!;
    const key = /Authenticator key {2}: (\S+)/.exec(r.stdout)![1]!;
    const c = new Client(t.app);
    const l = await c.post('/api/admin/auth/login', { email: 'cli.reviewer@example.com', password });
    expect(l.status).toBe(200);
    expect(
      (await c.post('/api/admin/auth/mfa', { challengeId: l.body.challengeId, code: authenticator.generate(key) })).body.staff.role,
    ).toBe('reviewer');

    const reset = run('admin-reset', ['--email', 'cli.reviewer@example.com'], envFor());
    expect(reset.status, reset.stderr).toBe(0);
    const again = /Temporary password : (\S+)/.exec(reset.stdout)![1]!;
    expect(again).not.toBe(password);
    expect((await new Client(t.app).post('/api/admin/auth/login', { email: 'cli.reviewer@example.com', password })).status).toBe(401);
  });

  it('shows usage on missing arguments, refuses a bad role, and an unknown member cannot be reset', () => {
    expect(run('admin-create', [], envFor()).status).toBe(1);
    expect(run('admin-create', ['--email', 'x@y.co', '--name', 'X', '--role', 'owner'], envFor()).status).toBe(1);
    expect(run('admin-create', ['--email', 'x@y.co', '--name', 'X', '--role', 'admin', '--password', 'hunter2'], envFor()).status).not.toBe(
      0,
    ); // no secret arguments exist
    expect(run('admin-reset', [], envFor()).status).toBe(1);
    expect(run('admin-reset', ['--email', 'nobody@example.com'], envFor()).status).toBe(1);
  });

  it('unlike the developer scripts it is allowed in production (that is how the first admin is created)', () => {
    const prod = {
      ...prodEnv({ APP_ORIGIN: 'https://app.example.com' }),
      ENCRYPTION_KEY: t.database.secrets!.ENCRYPTION_KEY,
      PASSWORD_PEPPER: t.database.secrets!.PASSWORD_PEPPER,
    };
    // the production environment validation refuses a database URL that does not look like production: so this proves the script reaches loadEnv in
    // production mode instead of refusing up front (the developer scripts say "Refusing to run")
    const r = run('admin-reset', ['--email', 'x@y.co'], { ...prod, DATABASE_URL: appUrl(t.database.name) });
    expect(r.stderr).not.toMatch(/Refusing to run/);
    const dev = run('approve-kyc', ['x@y.co'], { ...prod, DATABASE_URL: appUrl(t.database.name) });
    expect(dev.stderr).toMatch(/Refusing to run/);
    void ORIGIN;
  });
});
