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
// A connection URL of a real hosting domain, assembled at run time so this file does not contain one.
const prodUrl = ['postgresql://cashew_app:', 'Winter', '2026', '@aws-0-us-east-1.pooler.', 'supabase.com:6543/postgres'].join('');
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

  it.each([
    ['a Supabase secret key', () => `const k = "${['sb', 'secret', rnd(24)].join('_')}";`],
    ['a Supabase access token', () => `const t = "${'sbp_' + randomBytes(20).toString('hex')}";`],
    ['a Render API key', () => `const t = "${'rnd_' + rnd(28)}";`],
    ['an npm token', () => `//registry.npmjs.org/:_authToken=${'npm_' + rnd(30).slice(0, 36).padEnd(36, 'a')}\n`],
    ['a Google API key', () => `const k = "${'AIza' + rnd(40).slice(0, 35).padEnd(35, 'B')}";`],
    ['a PGP private key block', () => `${['-----BEGIN', 'PGP PRIVATE KEY BLOCK-----'].join(' ')}\nabc\n`],
  ])('also fails on %s', (_n, body) => {
    put('src/config.ts', body());
    expect(scan().status).toBe(1);
  });

  it('catches human-chosen passwords in password-named variables and in connection URLs, however short', () => {
    for (const body of [
      'SMTP_PASS=Tr0ub4dor&3Hunter22\n',
      'MAIL_PASSWORD: "Hunter2-Winter!"\n',
      'const DB_PASSWORD = "S3cretStuff9";\n',
      'DATABASE_URL=postgres://app:Hunter22x@db.internal:5432/app\n',
      `url: ${prodUrl}\n`,
    ]) {
      put('src/config.ts', body);
      expect(scan().status, body).toBe(1);
    }
  });

  it('does not flag references, paths, words-as-placeholders, local URLs or a documented demo password', () => {
    put(
      'src/ok.ts',
      [
        'SMTP_PASS=${SMTP_PASS}',
        'const ADMIN_PASSWORD = "/admin/password";',
        'password: process.env.SMTP_PASS,',
        'DATABASE_URL=postgresql://cashew_app.<ref>:THE-DATABASE-PASSWORD@aws-0-us-east-1.pooler.supabase.com:6543/postgres',
        "const a = 'postgres://user:password@localhost:5432/app';",
        "const b = 'postgres://app:Hunter22x@localhost:5432/app';",
        "export const DEMO_PASSWORD = 'Demo-Password-2026!'; // secret-scan:allow local demo account",
      ].join('\n'),
    );
    const r = scan();
    expect(r.status, r.stderr).toBe(0);
  });

  it('checks test files too for a connection URL of a real hosting domain (a pasted production URL), but not for a local one', () => {
    put('backend/test/local.ts', "const u = 'postgresql://app:Hunter22x@127.0.0.1:5432/app';\n");
    expect(scan().status).toBe(0);
    put('backend/test/prod.ts', `const u = '${prodUrl}';\n`);
    const r = scan();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('backend/test/prod.ts');
    expect(r.stderr).not.toContain('Winter2026');
  });

  it('passes on the real repository', () => {
    const r = run('check-secrets.mjs');
    expect(r.status, r.stderr).toBe(0);
  });
});

describe('scripts/audit-gate.mjs (AUDIT-OPS-01)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cashew-audit-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const advisory = (id: string, name: string, severity: string) => ({
    source: 1,
    name,
    title: `Problem in ${name}`,
    url: `https://github.com/advisories/${id}`,
    severity,
    range: '<9.9.9',
  });
  const report = (vulnerabilities: Record<string, unknown>) => ({ auditReportVersion: 2, vulnerabilities });
  const gate = (rep: unknown, exceptions: unknown[] = [], args: string[] = []) => {
    writeFileSync(join(dir, 'report.json'), JSON.stringify(rep));
    writeFileSync(join(dir, 'allow.json'), JSON.stringify({ exceptions }));
    return run('audit-gate.mjs', ['--json-file', join(dir, 'report.json'), '--allowlist', join(dir, 'allow.json'), ...args]);
  };
  const future = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const past = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const exception = (over: Record<string, unknown> = {}) => ({
    id: 'GHSA-aaaa-bbbb-cccc',
    package: 'left-pad',
    reason: 'no fix on this line',
    mitigation: 'inputs are bounded',
    expires: future,
    ...over,
  });
  const high = report({ 'left-pad': { severity: 'high', via: [advisory('GHSA-aaaa-bbbb-cccc', 'left-pad', 'high')] } });

  it('passes on a clean report and fails on an unaccepted high advisory, naming it', () => {
    expect(gate(report({})).status).toBe(0);
    const r = gate(high);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('ghsa-aaaa-bbbb-cccc');
    expect(r.stderr).toContain('left-pad');
  });
  it('accepts exactly the advisory an exception names, for that package, until its date', () => {
    const ok = gate(high, [exception()]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain('accepted');
    expect(ok.stdout).toContain(future);
    expect(gate(high, [exception({ package: 'another-package' })]).status).toBe(1); // another package
    expect(gate(high, [exception({ id: 'GHSA-xxxx-yyyy-zzzz' })]).status).toBe(1); // another advisory
  });
  it('fails again when an exception has expired, even if nothing else is wrong', () => {
    const r = gate(report({}), [exception({ expires: past })]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('EXPIRED');
    expect(gate(high, [exception({ expires: past })]).status).toBe(1);
  });
  it('refuses an exception without a reason, a mitigation or a date', () => {
    for (const bad of [{ reason: '' }, { mitigation: undefined }, { expires: 'someday' }, { expires: undefined }, { id: undefined }]) {
      const r = gate(report({}), [exception(bad)]);
      expect(r.status, JSON.stringify(bad)).toBe(1);
      expect(r.stderr).toContain('needs id, package, reason, mitigation');
    }
  });
  it('keeps the level: moderate is ignored by default and fails with --level moderate', () => {
    const moderate = report({ glob: { severity: 'moderate', via: [advisory('GHSA-mmmm-nnnn-oooo', 'glob', 'moderate')] } });
    expect(gate(moderate).status).toBe(0);
    expect(gate(moderate, [], ['--level', 'moderate']).status).toBe(1);
  });
  it('follows a vulnerability through the package that depends on the affected one', () => {
    const transitive = report({
      app: { severity: 'high', via: ['inner'] },
      inner: { severity: 'high', via: [advisory('GHSA-dddd-eeee-ffff', 'inner', 'high')] },
    });
    const r = gate(transitive);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('ghsa-dddd-eeee-ffff');
    expect(gate(transitive, [exception({ id: 'GHSA-dddd-eeee-ffff', package: 'inner' })]).status).toBe(0);
  });
  it('treats a report npm could not produce as a failure, never as a pass', () => {
    writeFileSync(join(dir, 'report.json'), JSON.stringify({ error: { code: 'ENOAUDIT', summary: 'registry unreachable' } }));
    const r = run('audit-gate.mjs', ['--json-file', join(dir, 'report.json'), '--allowlist', join(dir, 'none.json')]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('registry unreachable');
  });
  it('the repository allowlist is well formed: every exception is dated, explained and mitigated, and none is for ever', () => {
    const list = JSON.parse(readFileSync(join(repo, '.audit-allowlist.json'), 'utf8')) as { exceptions: Record<string, string>[] };
    expect(list.exceptions.length).toBeGreaterThan(0);
    for (const e of list.exceptions) {
      for (const k of ['id', 'package', 'reason', 'mitigation', 'expires']) expect(e[k], `${e.id}: ${k}`).toBeTruthy();
      expect(e.id).toMatch(/^GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}$/);
      expect(Date.parse(e.expires!)).not.toBeNaN();
      expect(Date.parse(e.expires!) - Date.now()).toBeLessThan(200 * 86_400_000); // time-boxed: a few months, not years
    }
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
