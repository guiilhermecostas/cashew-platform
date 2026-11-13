import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const run = (script: string, args: string[] = []) =>
  spawnSync(process.execPath, [join(repo, 'scripts', script), ...args], { encoding: 'utf8' });

const GITIGNORE = ['node_modules/', 'dist/', 'data/', '.env', '.env.*', '!.env.example', ''].join('\n');
// Built at run time so this file itself never contains a real-looking secret.
const rnd = (n: number) => randomBytes(n).toString('base64url').replace(/[-_]/g, 'a');
const liveKey = () => ['sk', 'live', rnd(24)].join('_');
const pem = () => ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ');

describe('scripts/check-secrets.mjs', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cashew-secrets-'));
    writeFileSync(join(dir, '.gitignore'), GITIGNORE);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const scan = () => run('check-secrets.mjs', ['--root', dir]);
  const put = (name: string, body: string) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), body);
  };

  it('passes on a clean tree with documented placeholders', () => {
    put(
      'backend/.env.example',
      'ENCRYPTION_KEY=\nPASSWORD_PEPPER=\nSMTP_PASS=\nSTRIPE_LIVE_SECRET_KEY=\nMAIL_FROM=Cash.ew <no-reply@your-domain.com>\n',
    );
    put(
      'docs/x.md',
      'Use `sk_live_...` and whsec_xxxxxxxxxxxxxxxxxxxx.\nDATABASE_URL=postgresql://cashew_app.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres\nENCRYPTION_KEY=<paste-here>\n',
    );
    const r = scan();
    expect(r.status, r.stderr).toBe(0);
  });

  it.each([
    ['a live Stripe key', () => `const k = "${liveKey()}";`],
    ['a private key', () => `${pem()}\nMIIEvQIBADANBgkqhkiG9w0B\n`],
    ['a real-looking ENCRYPTION_KEY', () => `ENCRYPTION_KEY=${randomBytes(32).toString('base64')}\n`],
    ['a real-looking PASSWORD_PEPPER', () => `PASSWORD_PEPPER: "${rnd(48)}1"\n`],
    ['an SMTP password', () => `SMTP_PASS=${rnd(24)}9X\n`],
    ['database credentials in a URL', () => `DATABASE_URL=postgresql://cashew_app:${rnd(18)}7q@db.host.test:5432/postgres\n`],
    ['an AWS key id', () => `key = AKIA${'ABCDEFGHJKLMNPQR'}\n`],
    ['a high-entropy token', () => `token = '${rnd(48)}Q7'\n`],
  ])('fails on %s and never prints the secret', (_n, body) => {
    const content = body();
    put('src/config.ts', content);
    const r = scan();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/config.ts');
    const secret = /([A-Za-z0-9_+/-]{24,})/.exec(content)?.[1];
    if (secret) expect(r.stderr).not.toContain(secret);
  });

  it('allows test fixtures with the right prefix but not an AWS key or a private key', () => {
    put('backend/test/helpers.ts', `const t = 'sk_test_unit0001'; const w = 'whsec_unit_test_secret';`);
    expect(scan().status).toBe(0);
    put('backend/test/keys.ts', `const p = '${pem()}';`);
    expect(scan().status).toBe(1);
  });

  it('honours the per-line escape comment', () => {
    put('src/a.ts', `const k = "${liveKey()}"; // secret-scan:allow documented example\n`);
    expect(scan().status).toBe(0);
  });

  it('ignores git-ignored local files (.env, data/, node_modules/, dist/)', () => {
    put('backend/.env', `ENCRYPTION_KEY=${randomBytes(32).toString('base64')}\n`);
    put('backend/data/x.txt', liveKey());
    put('node_modules/a/index.js', liveKey());
    put('frontend/dist/a.js', liveKey());
    expect(scan().status).toBe(0);
  });

  it('fails when .gitignore does not protect .env', () => {
    writeFileSync(join(dir, '.gitignore'), 'node_modules/\n');
    const r = scan();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('.gitignore');
  });

  it('passes on the real repository', () => {
    const r = run('check-secrets.mjs');
    expect(r.status, r.stderr).toBe(0);
  });
});

describe('scripts/generate-secrets.mjs', () => {
  it('prints a valid ENCRYPTION_KEY and PASSWORD_PEPPER, different every time, and writes nothing', () => {
    const a = run('generate-secrets.mjs');
    const b = run('generate-secrets.mjs');
    expect(a.status).toBe(0);
    const parse = (out: string) =>
      Object.fromEntries(
        out
          .trim()
          .split('\n')
          .map((l) => l.split(/=(.*)/s).slice(0, 2)),
      );
    const x = parse(a.stdout);
    expect(Buffer.from(x.ENCRYPTION_KEY!, 'base64')).toHaveLength(32);
    expect(x.PASSWORD_PEPPER!.length).toBeGreaterThanOrEqual(32);
    expect(x.PASSWORD_PEPPER).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(parse(b.stdout).ENCRYPTION_KEY).not.toBe(x.ENCRYPTION_KEY);
    expect(a.stdout.trim().split('\n')).toHaveLength(2);
  });

  it('writes a mode-600 file only with --out, and never overwrites', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cashew-gen-'));
    try {
      const file = join(dir, 'secrets.env');
      expect(run('generate-secrets.mjs', ['--out', file]).status).toBe(0);
      expect(existsSync(file)).toBe(true);
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(readFileSync(file, 'utf8')).toMatch(/^ENCRYPTION_KEY=.+\nPASSWORD_PEPPER=.+\n$/);
      const again = run('generate-secrets.mjs', ['--out', file]);
      expect(again.status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
