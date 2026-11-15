import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p: string) => readFileSync(join(repo, p), 'utf8');

interface EnvVar {
  key: string;
  value?: string;
  sync?: boolean;
  generateValue?: boolean;
}
const blueprint = yaml.load(read('render.yaml')) as { services: Array<Record<string, unknown> & { envVars: EnvVar[] }> };
const svc = blueprint.services[0]!;
const vars = svc.envVars;

/** Variable names the backend reads (every `KEY:` of the Zod schema). */
const schemaKeys = [...read('backend/src/config/env.ts').matchAll(/^ {2}([A-Z][A-Z0-9_]+):/gm)].map((m) => m[1]!);
/** Set by the platform / build, not read from the app's schema. */
const PLATFORM = new Set(['NODE_VERSION', 'UV_THREADPOOL_SIZE']); // read by the platform / by Node itself, not by our env schema
const REQUIRED_IN_PROD = [
  'APP_ORIGIN',
  'TRUST_PROXY',
  'COOKIE_SECURE',
  'ENCRYPTION_KEY',
  'PASSWORD_PEPPER',
  'DATABASE_URL',
  'MAIL_DRIVER',
  'SMTP_HOST',
  'MAIL_FROM',
];

describe('render.yaml', () => {
  it('describes one Node web service in Virginia (next to the Supabase project) with the readiness check', () => {
    expect(blueprint.services).toHaveLength(1);
    expect(svc).toMatchObject({
      type: 'web',
      runtime: 'node',
      region: 'virginia',
      healthCheckPath: '/readyz',
      startCommand: 'node backend/dist/server.js',
    });
    expect(String(svc.buildCommand)).toContain('npm ci --include=dev');
    expect(String(svc.buildCommand)).toContain('npm run build');
  });

  it('pins a Node version that satisfies engines (>= 22.13) and .nvmrc', () => {
    const v = vars.find((x) => x.key === 'NODE_VERSION')!.value!;
    const [major, minor] = v.split('.').map(Number);
    expect(major! > 22 || (major === 22 && minor! >= 13)).toBe(true);
    expect(Number(read('.nvmrc').trim().split('.')[0])).toBe(major);
    expect(JSON.parse(read('package.json')).engines.node).toBe('>=22.13');
  });

  it('declares every variable the production boot requires', () => {
    const keys = vars.map((v) => v.key);
    for (const k of REQUIRED_IN_PROD) expect(keys, k).toContain(k);
  });

  it('only declares variables the backend knows (no typos, no stale names)', () => {
    for (const v of vars) expect(schemaKeys.includes(v.key) || PLATFORM.has(v.key), v.key).toBe(true);
  });

  it('keeps every secret out of the file: sync:false, never a value, never generateValue for the permanent keys', () => {
    const secret = ['ENCRYPTION_KEY', 'PASSWORD_PEPPER', 'DATABASE_URL', 'SMTP_PASS', 'SMTP_USER', 'SMTP_HOST', 'MAIL_FROM', 'APP_ORIGIN'];
    for (const k of secret) {
      const v = vars.find((x) => x.key === k)!;
      expect(v.sync, k).toBe(false);
      expect(v.value, k).toBeUndefined();
      expect(v.generateValue, k).toBeUndefined();
    }
    expect(vars.some((v) => v.generateValue)).toBe(false);
    expect(read('render.yaml')).not.toMatch(/sk_live_[A-Za-z0-9]|whsec_[A-Za-z0-9]|postgres(ql)?:\/\/[^\s<]+:[^\s<]+@/);
  });

  it('pins the development-only switches off and the safe production settings on', () => {
    const val = (k: string) => vars.find((v) => v.key === k)?.value;
    expect(val('NODE_ENV')).toBe('production');
    expect(val('KYC_AUTO_APPROVE')).toBe('false');
    expect(val('WEBHOOK_ALLOW_PRIVATE_TARGETS')).toBe('false');
    expect(val('COOKIE_SECURE')).toBe('true');
    expect(val('HOST')).toBe('0.0.0.0');
    expect(val('MAIL_DRIVER')).toBe('smtp');
    expect(val('TRUST_PROXY')).toBe('1');
    expect(val('PORT')).toBeUndefined(); // Render injects it
  });

  it('keeps the uploads on the persistent disk', () => {
    const disk = svc.disk as { mountPath: string };
    const upload = vars.find((v) => v.key === 'UPLOAD_DIR')!.value!;
    expect(upload.startsWith(`${disk.mountPath}/`)).toBe(true);
  });

  it('boots the backend config when the secrets are filled in (the owner pastes real ones)', () => {
    const filled: Record<string, string> = {
      APP_ORIGIN: 'https://pay.example.test',
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      PASSWORD_PEPPER: randomBytes(48).toString('base64url'),
      DATABASE_URL: `postgresql://cashew_app.abcdefghijklmnop:${randomBytes(18).toString('base64url')}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require`,
      SMTP_HOST: 'smtp.provider.test',
      SMTP_USER: 'apikey',
      SMTP_PASS: randomBytes(18).toString('base64url'),
      MAIL_FROM: 'Cash.ew <no-reply@pay.example.test>',
    };
    const env: Record<string, string> = { RENDER: 'true', PORT: '10000' };
    for (const v of vars) env[v.key] = v.sync === false ? filled[v.key]! : v.value!;
    for (const k of Object.keys(env)) expect(env[k], k).toBeDefined();
    const loaded = loadEnv(env as NodeJS.ProcessEnv);
    expect(loaded.isProd).toBe(true);
    expect(loaded.trustProxy).toBe(1);
    expect(loaded.smtp?.port).toBe(587);
  });
});

describe('build and install hardening (AUDIT-OPS-03, -04, -13, -21)', () => {
  const buildCommand = String(svc.buildCommand);
  it('never runs a dependency install script where the platform hands over every secret', () => {
    expect(buildCommand).toContain('npm ci --include=dev --ignore-scripts');
    expect(buildCommand).toContain('npm prune --omit=dev --ignore-scripts');
    const docker = read('Dockerfile');
    for (const line of docker.split('\n').filter((l) => /RUN npm ci/.test(l))) expect(line, line).toContain('--ignore-scripts');
  });
  it('deploys only after the CI passed, and builds no pull-request previews', () => {
    expect(svc.autoDeployTrigger).toBe('checksPass');
    expect(svc.previews).toEqual({ generation: 'off' });
  });
  it('pins the Node patch and the base image by digest, in step with each other', () => {
    const docker = read('Dockerfile');
    const render = vars.find((x) => x.key === 'NODE_VERSION')!.value!;
    expect(docker).toContain(`ARG NODE_VERSION=${render}`);
    expect(docker).toMatch(/^ARG NODE_DIGEST=sha256:[0-9a-f]{64}$/m);
    const froms = docker.split('\n').filter((l) => /^FROM /.test(l));
    expect(froms).toHaveLength(3);
    for (const f of froms) expect(f).toContain('node:${NODE_VERSION}-slim@${NODE_DIGEST}');
  });
  it('removes the package managers from the runtime image', () => {
    const docker = read('Dockerfile');
    const runtime = docker.slice(docker.indexOf('AS runtime'));
    expect(runtime).toMatch(/rm -rf [^\n]*\/usr\/local\/lib\/node_modules\/npm/);
  });
  it('compiles the staff tools next to the server, because production has no tsx', () => {
    const tsup = read('backend/tsup.config.ts');
    expect(tsup).toContain("'admin-create': 'src/scripts/admin-create.ts'");
    expect(tsup).toContain("'admin-reset': 'src/scripts/admin-reset.ts'");
    expect(tsup).toContain("server: 'src/server.ts'");
  });
  it('has a root .npmrc that refuses a wrong Node, pins new dependencies and keeps the audit level', () => {
    const rc = read('.npmrc');
    for (const l of ['engine-strict=true', 'audit-level=high', 'save-exact=true']) expect(rc).toContain(l);
    expect(rc).not.toMatch(/^ignore-scripts=true/m); // the embedded PostgreSQL of the tests needs its postinstall step
  });
  it('declares the thread pool size for the platform and the server sets its own default', () => {
    expect(vars.find((x) => x.key === 'UV_THREADPOOL_SIZE')?.value).toBe('12');
    expect(
      read('backend/src/server.ts')
        .split('\n')
        .find((l) => l.startsWith('import')),
    ).toContain('threadpool');
  });
});

describe('Dockerfile', () => {
  const docker = read('Dockerfile');
  it('is multi-stage, runs as a non-root user, has a HEALTHCHECK and never copies secrets', () => {
    expect((docker.match(/^FROM /gm) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(docker).toMatch(/^USER (?!root)\S+/m);
    expect(docker).toMatch(/^HEALTHCHECK /m);
    expect(docker).toMatch(/npm ci --omit=dev/);
    expect(docker).not.toMatch(/COPY[^\n]*\.env(?!\.example)/);
    expect(docker).toMatch(/^ARG NODE_VERSION=22\./m);
  });
  it('.dockerignore keeps env files, data and tests out of the build context', () => {
    const ignore = read('.dockerignore');
    for (const p of ['.env', '**/data', '**/node_modules', '**/dist', '**/test']) expect(ignore, p).toContain(p);
  });
});
