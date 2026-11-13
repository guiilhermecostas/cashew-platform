import { isIP } from 'node:net';
import { z } from 'zod';
import { parseIpAllowList } from '../lib/ip-allowlist.js';
import { parseMailbox } from '../lib/mailbox.js';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

/** Optional Stripe credential. An empty value counts as "not set". The message never echoes the value (it is a secret). */
const stripeKey = (prefix: string, what: string) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .string()
      .trim()
      .refine((v) => v.startsWith(prefix) && v.length >= prefix.length + 8, `must be a ${what} (starts with ${prefix})`)
      .optional(),
  );

/** An empty value (`KEY=` in an env file) counts as "not set". */
const emptyToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), schema);

/** Parses a PostgreSQL URL without ever putting its (secret) parts into an error message; null when it is not one. */
export function parseDatabaseUrl(
  v: string,
): { user: string; password: string; host: string; port: string; database: string; sslmode: string | null } | null {
  try {
    const u = new URL(v);
    if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') return null;
    if (!u.hostname || !u.pathname.slice(1)) return null;
    return {
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      host: u.hostname,
      port: u.port,
      database: decodeURIComponent(u.pathname.slice(1)),
      sslmode: u.searchParams.get('sslmode'),
    };
  } catch {
    return null;
  }
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  /** Browser origin(s) allowed to call the API with cookies (comma-separated). Exact match, no wildcards. */
  APP_ORIGIN: z.string().default('http://localhost:5173'),
  /** PostgreSQL connection URL of the APPLICATION role (cashew_app): postgres://cashew_app[.<project-ref>]:<password>@<host>:<port>/postgres?sslmode=require */
  DATABASE_URL: z
    .string()
    .trim()
    .refine((v) => parseDatabaseUrl(v) !== null, 'must be a postgres:// or postgresql:// URL (docs/environment.md)'),
  /** PEM of the CA that signed the database server certificate (strict TLS verification against a private CA, e.g. Supabase's). Optional. */
  DATABASE_CA_CERT: emptyToUndefined(z.string().max(20_000).optional()),
  /** Connections this process may hold open. Keep (instances x this) below the pooler's client limit. */
  DATABASE_POOL_MAX: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(1).max(100).default(10)),
  /** Server-side limit for one statement inside a transaction (milliseconds). */
  DATABASE_STATEMENT_TIMEOUT_MS: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().min(1000).max(120_000).default(15_000),
  ),
  UPLOAD_DIR: z.string().default('./data/uploads'),
  /** 32 random bytes, base64. Field-level AES-256-GCM key for PII / bank details / MFA secrets. */
  ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'ENCRYPTION_KEY must be 32 bytes, base64-encoded'),
  /** Secret mixed into every password before hashing (HMAC-SHA256). Rotating it invalidates all passwords. */
  PASSWORD_PEPPER: z.string().min(32, 'PASSWORD_PEPPER must be at least 32 characters'),
  COOKIE_SECURE: bool.optional(),
  /**
   * Which proxies to trust for X-Forwarded-* (client IP for rate limits/audit, protocol for secure cookies and HSTS).
   * `false` | `true` (every hop: spoofable, avoid) | a hop count such as `1` | a comma-separated list of proxy IPs/CIDRs. Required in production.
   */
  TRUST_PROXY: z.string().trim().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Dev helper: approve KYC automatically 3 s after submission. Refused in production. */
  KYC_AUTO_APPROVE: bool.default('false'),
  /** If set, the built web app (frontend/dist) is served from the same origin with a strict CSP. */
  WEB_DIST: z.string().optional(),
  /**
   * Development only: let webhook endpoints point at http://localhost / 127.0.0.1 (any port) so you can receive webhooks on your own machine.
   * Refused at boot when NODE_ENV=production. It never relaxes anything else: private networks, link-local and metadata addresses stay blocked.
   */
  WEBHOOK_ALLOW_PRIVATE_TARGETS: bool.default('false'),

  // ── Mail ────────────────────────────────────────────────────────────────────────────────────────────────────────
  /** `console` writes to the dev mailbox (development/test only: refused in production). `smtp` sends through a real provider. */
  MAIL_DRIVER: z.enum(['console', 'smtp']).default('console'),
  SMTP_HOST: emptyToUndefined(z.string().trim().min(1).max(253).optional()),
  SMTP_PORT: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(1).max(65535).default(587)),
  /** true = implicit TLS from the first byte (port 465). false = plain connection upgraded with STARTTLS (587), which is then mandatory. */
  SMTP_SECURE: bool.default('false'),
  SMTP_USER: emptyToUndefined(z.string().max(512).optional()),
  SMTP_PASS: emptyToUndefined(z.string().max(1024).optional()),
  /** Sender, e.g. `Cash.ew <no-reply@your-domain>`. Must be a valid mailbox on a domain you authenticated (SPF/DKIM). */
  MAIL_FROM: emptyToUndefined(z.string().trim().max(320).optional()),
  MAIL_REPLY_TO: emptyToUndefined(z.string().trim().max(320).optional()),

  /**
   * Staff console (ADR-0014): only these client addresses (comma-separated IPs / CIDR ranges) may use /api/admin; everybody else gets a plain 404.
   * Optional (empty = no restriction: the password and the authenticator code still protect it). Recommended in production.
   */
  ADMIN_ALLOWED_IPS: emptyToUndefined(z.string().trim().max(2000).optional()),

  // ── Stripe (platform keys, server-side only; all optional) ──────────────────────────────────────────────────────
  // A TEST variable must hold a test credential and a LIVE variable a live one: a mix-up is refused at boot.
  /** Without Stripe test keys, test mode runs on the built-in sandbox gateway. Without live keys, live payments answer 503. */
  STRIPE_TEST_SECRET_KEY: stripeKey('sk_test_', 'Stripe TEST secret key'),
  STRIPE_TEST_PUBLISHABLE_KEY: stripeKey('pk_test_', 'Stripe TEST publishable key'),
  STRIPE_TEST_WEBHOOK_SECRET: stripeKey('whsec_', 'Stripe webhook signing secret'),
  STRIPE_LIVE_SECRET_KEY: stripeKey('sk_live_', 'Stripe LIVE secret key'),
  STRIPE_LIVE_PUBLISHABLE_KEY: stripeKey('pk_live_', 'Stripe LIVE publishable key'),
  STRIPE_LIVE_WEBHOOK_SECRET: stripeKey('whsec_', 'Stripe webhook signing secret'),
});

export interface StripeModeConfig {
  secretKey?: string;
  publishableKey?: string;
  webhookSecret?: string;
}

/** Fastify's `trustProxy` setting, parsed: nothing, every hop, a number of hops, or an explicit list of proxy addresses/CIDRs. */
export type TrustProxy = boolean | number | string[];

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: { name?: string; address: string };
  replyTo?: string;
}

export type Env = Omit<z.infer<typeof EnvSchema>, 'TRUST_PROXY'> & {
  isProd: boolean;
  isTest: boolean;
  origins: string[];
  cookieSecure: boolean;
  encryptionKey: Buffer;
  /** Parsed TRUST_PROXY (see {@link TrustProxy}). */
  trustProxy: TrustProxy;
  /** Parsed ADMIN_ALLOWED_IPS (validated); empty = the staff console is not restricted by address. */
  adminAllowedIps: string[];
  /** Present when MAIL_DRIVER=smtp (validated). */
  smtp?: SmtpConfig;
  stripe: { test: StripeModeConfig; live: StripeModeConfig };
};

/** `false`, `true`, `2` (hops) or `10.0.0.0/8, 172.16.0.0/12` -> a value for Fastify's `trustProxy`; null when the text is not one of those. */
export function parseTrustProxy(raw: string | undefined): TrustProxy | null {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === '' || v === 'false') return false;
  if (v === 'true') return true;
  if (/^\d+$/.test(v)) {
    const n = Number(v);
    return n === 0 ? false : n <= 10 ? n : null;
  }
  const parts = v.split(',').map((p) => p.trim());
  const ok = parts.every((p) => {
    const [addr, prefix, extra] = p.split('/');
    if (extra !== undefined || !addr || !isIP(addr)) return false;
    if (prefix === undefined) return true;
    return /^\d+$/.test(prefix) && Number(prefix) <= (isIP(addr) === 4 ? 32 : 128);
  });
  return ok ? parts : null;
}

/**
 * TRUST_PROXY as Fastify's `trustProxy` option. Fastify (5.x) treats a bare number as "trust nothing" on purpose, so a hop count is turned into
 * a function: the first `hops` addresses (the socket peer, then the X-Forwarded-For entries from the right) are trusted and the client is the
 * next one. With `1` behind one proxy that is exactly the address the proxy saw; entries a client prepends to X-Forwarded-For are ignored.
 */
export const fastifyTrustProxy = (t: TrustProxy): boolean | string[] | ((address: string, hop: number) => boolean) =>
  typeof t === 'number' ? (_address, hop) => hop < t : t;

/** Values that were obviously never replaced: a template word, one repeated character, too few distinct characters. */
const looksLikePlaceholder = (v: string) => /change[-_ ]?me|replace[-_ ]?me|placeholder|example|your[-_ ]/i.test(v) || new Set(v).size < 10;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  const fail = (lines: string[]): never => {
    throw new Error(
      `Invalid environment configuration:\n${lines.map((l) => `  • ${l}`).join('\n')}\n\nSee docs/environment.md (local: run \`npm run setup\`; production: docs/deployment.md). Values are never printed.`,
    );
  };
  if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const e = parsed.data;
  const isProd = e.NODE_ENV === 'production';
  const origins = e.APP_ORIGIN.split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);

  // Every problem is collected and reported at once, so one deploy attempt is enough to fix them all. Messages never contain values.
  const problems: string[] = [];
  const trustProxy = parseTrustProxy(e.TRUST_PROXY);
  if (trustProxy === null)
    problems.push('TRUST_PROXY: use false, true, a number of proxy hops (e.g. 1) or a comma-separated list of proxy IPs/CIDRs');

  const adminIps = parseIpAllowList(e.ADMIN_ALLOWED_IPS);
  if ('problem' in adminIps) problems.push(`ADMIN_ALLOWED_IPS: ${adminIps.problem}`);

  const smtpMissing = (['SMTP_HOST', 'MAIL_FROM'] as const).filter((k) => !e[k]);
  const from = e.MAIL_FROM ? parseMailbox(e.MAIL_FROM) : null;
  if (e.MAIL_FROM && !from) problems.push('MAIL_FROM: must be a valid mailbox, e.g. Cash.ew <no-reply@your-domain.com>');
  if (e.MAIL_REPLY_TO && !parseMailbox(e.MAIL_REPLY_TO)) problems.push('MAIL_REPLY_TO: must be a valid mailbox');
  if (!!e.SMTP_USER !== !!e.SMTP_PASS) problems.push('SMTP_USER and SMTP_PASS: set both or neither');
  if (e.MAIL_DRIVER === 'smtp') for (const k of smtpMissing) problems.push(`${k}: required when MAIL_DRIVER=smtp`);

  if (isProd) {
    if (e.KYC_AUTO_APPROVE) problems.push('KYC_AUTO_APPROVE: must not be enabled in production');
    const dbUrl = parseDatabaseUrl(e.DATABASE_URL);
    if (dbUrl) {
      if (!['require', 'verify-ca', 'verify-full'].includes(dbUrl.sslmode ?? ''))
        problems.push('DATABASE_URL: must require TLS in production (add ?sslmode=require)');
      if (dbUrl.user !== 'cashew_app' && !dbUrl.user.startsWith('cashew_app.'))
        problems.push(
          'DATABASE_URL: must connect as the least-privilege role cashew_app (cashew_app.<project-ref> through the Supabase pooler), never postgres or service_role',
        );
      if (looksLikePlaceholder(dbUrl.password)) problems.push('DATABASE_URL: the password looks like a placeholder');
      if (source.RENDER === 'true' && /^db\.[a-z0-9]+\.supabase\.co$/.test(dbUrl.host))
        problems.push(
          'DATABASE_URL: this is the direct (IPv6-only) Supabase host, which Render cannot reach; use the pooler host aws-0-<region>.pooler.supabase.com',
        );
    }
    if (source.DATABASE_ADMIN_URL?.trim())
      problems.push('DATABASE_ADMIN_URL: the admin connection is for one-off tools and must not be set on the server');
    if (origins.length === 0 || origins.some((o) => !/^https:\/\/[^/\s]+$/.test(o)))
      problems.push('APP_ORIGIN: must be one or more https:// origins (no path) in production');
    if (e.COOKIE_SECURE === false) problems.push('COOKIE_SECURE: cannot be disabled in production');
    if (e.WEBHOOK_ALLOW_PRIVATE_TARGETS) problems.push('WEBHOOK_ALLOW_PRIVATE_TARGETS: must not be enabled in production');
    if (e.TRUST_PROXY === undefined)
      problems.push(
        'TRUST_PROXY: must be set explicitly in production (e.g. 1 behind one proxy, false when the API faces the internet directly)',
      );
    if (e.MAIL_DRIVER !== 'smtp') problems.push('MAIL_DRIVER: must be smtp in production (the console mailer is development only)');
    if (looksLikePlaceholder(e.ENCRYPTION_KEY))
      problems.push('ENCRYPTION_KEY: looks like a placeholder; generate a real one (npm run secrets:generate)');
    if (looksLikePlaceholder(e.PASSWORD_PEPPER))
      problems.push('PASSWORD_PEPPER: looks like a placeholder; generate a real one (npm run secrets:generate)');
    if (e.SMTP_PASS && looksLikePlaceholder(e.SMTP_PASS)) problems.push('SMTP_PASS: looks like a placeholder');
    if (e.HOST === '127.0.0.1' && source.RENDER === 'true')
      problems.push('HOST: must be 0.0.0.0 on Render so the platform can reach the service');
  }
  for (const [mode, secret, publishable] of [
    ['TEST', e.STRIPE_TEST_SECRET_KEY, e.STRIPE_TEST_PUBLISHABLE_KEY],
    ['LIVE', e.STRIPE_LIVE_SECRET_KEY, e.STRIPE_LIVE_PUBLISHABLE_KEY],
  ] as const) {
    if (!!secret !== !!publishable) problems.push(`STRIPE_${mode}_SECRET_KEY / STRIPE_${mode}_PUBLISHABLE_KEY: set both, or neither`);
  }
  if (problems.length) return fail(problems);

  const { TRUST_PROXY: _tp, ...rest } = e;
  return {
    ...rest,
    isProd,
    isTest: e.NODE_ENV === 'test',
    origins,
    cookieSecure: e.COOKIE_SECURE ?? isProd,
    encryptionKey: Buffer.from(e.ENCRYPTION_KEY, 'base64'),
    trustProxy: trustProxy as TrustProxy,
    adminAllowedIps: 'entries' in adminIps ? adminIps.entries : [],
    ...(e.MAIL_DRIVER === 'smtp' && from
      ? {
          smtp: {
            host: e.SMTP_HOST!,
            port: e.SMTP_PORT,
            secure: e.SMTP_SECURE,
            ...(e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASS! } : {}),
            from,
            ...(e.MAIL_REPLY_TO ? { replyTo: e.MAIL_REPLY_TO } : {}),
          },
        }
      : {}),
    stripe: {
      test: {
        secretKey: e.STRIPE_TEST_SECRET_KEY,
        publishableKey: e.STRIPE_TEST_PUBLISHABLE_KEY,
        webhookSecret: e.STRIPE_TEST_WEBHOOK_SECRET,
      },
      live: {
        secretKey: e.STRIPE_LIVE_SECRET_KEY,
        publishableKey: e.STRIPE_LIVE_PUBLISHABLE_KEY,
        webhookSecret: e.STRIPE_LIVE_WEBHOOK_SECRET,
      },
    },
  };
}
