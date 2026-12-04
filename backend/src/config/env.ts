import { isIP } from 'node:net';
import { z } from 'zod';
import { Keyring } from '../lib/keyring.js';
import { PepperRing } from '../lib/peppers.js';
import { parseIpAllowList } from '../lib/ip-allowlist.js';
import { parseMailbox } from '../lib/mailbox.js';
import { CLOUDFLARE_KEY_ID, DEFAULT_STUN, parseIceUrls, type MeetIceConfig } from '../lib/ice-servers.js';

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
  /** Identity documents of an account that never submitted its verification are removed after this many days without a new upload (0 = never). */
  KYC_DRAFT_TTL_DAYS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).max(3650).default(90)),
  /** 32 random bytes, base64: the original single master key (the key `k1` of the ring). Optional when ENCRYPTION_KEYRING is set. */
  ENCRYPTION_KEY: emptyToUndefined(z.string().optional()),
  /** The key ring: `k2:<base64 32 bytes>,k1:<base64 32 bytes>` (every master key that may still be needed to read data). See lib/keyring.ts. */
  ENCRYPTION_KEYRING: emptyToUndefined(z.string().max(2000).optional()),
  /** The key id that encrypts new data (default: the first of ENCRYPTION_KEYRING, else `k1`). */
  ENCRYPTION_ACTIVE: emptyToUndefined(z.string().max(16).optional()),
  /** Secret mixed into every password before hashing (HMAC-SHA256): the pepper `p1`. Optional when PASSWORD_PEPPERS is set. */
  PASSWORD_PEPPER: emptyToUndefined(z.string().min(32, 'PASSWORD_PEPPER must be at least 32 characters').optional()),
  /** The pepper ring: `p2:<secret>,p1:<secret>`. Rotating a pepper no longer invalidates passwords: they are rehashed at the next sign-in. */
  PASSWORD_PEPPERS: emptyToUndefined(z.string().max(2000).optional()),
  /** The pepper id that hashes new passwords (default: the first of PASSWORD_PEPPERS, else `p1`). */
  PASSWORD_PEPPER_ACTIVE: emptyToUndefined(z.string().max(16).optional()),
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
   * Face verification of Brazilian accounts (ADR-0031): after the application is submitted, the person gets an e-mail with a link to a short recording.
   * `on` by default (development and production); `off` by default when NODE_ENV=test (the tests that cover it switch it on). With `off`, Brazilian
   * applications work exactly as before. The link travels by e-mail, so it only reaches people once the mail provider is configured and verified.
   */
  FACE_VERIFICATION: emptyToUndefined(
    z
      .string()
      .refine((v) => v === 'on' || v === 'off', 'must be on or off')
      .transform((v) => v as 'on' | 'off')
      .optional(),
  ),
  /**
   * The language a first-time visitor starts in is chosen by the country of their IP address (ADR-0033). When the platform in front of the app tells the
   * country in a request header (Cloudflare does: `CF-IPCountry`), that header is used first; otherwise (or when it carries nothing usable) the server
   * looks the address up in its own table of Brazilian address blocks. A header name, or `off` to ignore every header and use the table only. Default `cf-ipcountry`.
   * A visitor who sends the header themselves only changes their own starting language, so nothing depends on it being unforgeable.
   */
  GEO_COUNTRY_HEADER: emptyToUndefined(
    z
      .string()
      .trim()
      .refine((v) => v.toLowerCase() === 'off' || /^[A-Za-z0-9-]{1,40}$/.test(v), 'must be a header name (letters, digits, "-") or off')
      .optional(),
  ),

  /**
   * Staff console (ADR-0014): only these client addresses (comma-separated IPs / CIDR ranges) may use /api/admin; everybody else gets a plain 404.
   * Optional (empty = no restriction: the password and the authenticator code still protect it). Recommended in production.
   */
  ADMIN_ALLOWED_IPS: emptyToUndefined(z.string().trim().max(2000).optional()),
  /**
   * When `true`, production REFUSES TO BOOT without ADMIN_ALLOWED_IPS (unless ADMIN_ALLOW_ANY_IP=true): the owner's switch to make the network
   * restriction of the staff console mandatory. Off by default so an existing deployment keeps starting; without it a loud warning is logged.
   */
  STRICT_ADMIN_NETWORK: bool.default('false'),
  /** The owner's explicit decision to serve the staff console from any address (silences the warning and satisfies STRICT_ADMIN_NETWORK). */
  ADMIN_ALLOW_ANY_IP: bool.default('false'),
  /**
   * Meet (ADR-0038): how the browsers of a meeting find each other. `MEET_STUN_URLS`: comma-separated `stun:host:port` addresses (default: Cloudflare's
   * public STUN server). `MEET_TURN_URLS` + `MEET_TURN_SECRET`: OPTIONAL relay (coturn with `use-auth-secret`), for people behind strict firewalls: set both or neither.
   */
  MEET_STUN_URLS: emptyToUndefined(z.string().trim().max(1000).optional()),
  MEET_TURN_URLS: emptyToUndefined(z.string().trim().max(1000).optional()),
  MEET_TURN_SECRET: emptyToUndefined(z.string().max(512).optional()),
  /** Or Cloudflare's TURN service instead of your own relay: the id of the TURN key and its API token (the server asks Cloudflare for credentials at every join). */
  MEET_CLOUDFLARE_TURN_KEY_ID: emptyToUndefined(z.string().trim().max(64).optional()),
  MEET_CLOUDFLARE_TURN_API_TOKEN: emptyToUndefined(z.string().trim().max(512).optional()),
  /**
   * Sale notifications on the phone (ADR-0045): the VAPID key pair identifies this server to the browsers' push services, and `VAPID_SUBJECT` is a contact
   * (`mailto:` or an https URL) they may use. Set all three or none: with none the notifications are simply off (the toggle is not offered).
   * Generate once with `npm run push:keys -w @cashew/backend`; the public key is public, the private one is a secret.
   */
  VAPID_PUBLIC_KEY: emptyToUndefined(z.string().trim().max(200).optional()),
  VAPID_PRIVATE_KEY: emptyToUndefined(z.string().trim().max(200).optional()),
  VAPID_SUBJECT: emptyToUndefined(z.string().trim().max(320).optional()),
  /** Adds `preload` (and a 2-year max-age) to Strict-Transport-Security. Only for a domain that is ready for the browsers' HSTS preload list. */
  HSTS_PRELOAD: bool.default('false'),
  /** Contact published in /.well-known/security.txt (RFC 9116): an e-mail address or an https URL. Defaults to the support address. */
  SECURITY_CONTACT: emptyToUndefined(z.string().trim().max(320).optional()),
  /** Uploads (identity documents): refuse with 503 when the disk has less than this much free space (MB). */
  UPLOAD_MIN_FREE_MB: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).max(100_000).default(150)),
  /** Uploads: bytes one client network may send per hour (MB) and all clients together per hour (MB). */
  UPLOAD_IP_BUDGET_MB: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(1).max(10_000).default(40)),
  UPLOAD_GLOBAL_BUDGET_MB: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(1).max(100_000).default(500)),

  /** Requests per minute ONE account (reads / writes) or ONE staff member may make, however many networks they come from. */
  ACCOUNT_READS_PER_MIN: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(1).max(1_000_000).optional()),
  ACCOUNT_WRITES_PER_MIN: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(1).max(1_000_000).optional()),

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

export type Env = Omit<z.infer<typeof EnvSchema>, 'TRUST_PROXY' | 'PASSWORD_PEPPER'> & {
  /** The ACTIVE pepper secret (for the few keyed hashes that predate the rings; passwords go through `peppers`). */
  PASSWORD_PEPPER: string;
  isProd: boolean;
  isTest: boolean;
  origins: string[];
  cookieSecure: boolean;
  /** The key ring: what encrypts and decrypts data at rest and derives every keyed hash (lib/keyring.ts). */
  encryptionKey: Keyring;
  /** The pepper ring: what passwords are mixed with before Argon2 (lib/peppers.ts). */
  peppers: PepperRing;
  /** Parsed TRUST_PROXY (see {@link TrustProxy}). */
  trustProxy: TrustProxy;
  /** Parsed ADMIN_ALLOWED_IPS (validated); empty = the staff console is not restricted by address. */
  adminAllowedIps: string[];
  /** Present when MAIL_DRIVER=smtp (validated). */
  smtp?: SmtpConfig;
  /** Whether the face verification is on (FACE_VERIFICATION; default on, off under NODE_ENV=test). */
  faceVerification: boolean;
  /** The request header that carries the visitor's country (lower-case), or null when no header is trusted (GEO_COUNTRY_HEADER=off). */
  geoCountryHeader: string | null;
  /** Meet's connection servers (MEET_STUN_URLS, MEET_TURN_URLS, MEET_TURN_SECRET): validated. */
  meet: MeetIceConfig;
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

  // Fail closed (AUDIT-HTTP-19): a service that runs on a hosting platform but forgot NODE_ENV would silently start with the DEVELOPMENT defaults
  // (dev routes with an unauthenticated mailbox, the console mailer, relaxed cookies). The platform's own marker says it is deployed.
  const deployed = ['RENDER', 'DYNO', 'FLY_APP_NAME', 'K_SERVICE', 'KUBERNETES_SERVICE_HOST', 'AWS_EXECUTION_ENV', 'VERCEL'].some(
    (k) => !!source[k],
  );
  if (deployed && source.NODE_ENV === undefined)
    problems.push('NODE_ENV: must be set explicitly (production) on a hosting platform; the unset default is development');

  const smtpMissing = (['SMTP_HOST', 'MAIL_FROM'] as const).filter((k) => !e[k]);
  const from = e.MAIL_FROM ? parseMailbox(e.MAIL_FROM) : null;
  if (e.MAIL_FROM && !from) problems.push('MAIL_FROM: must be a valid mailbox, e.g. Cash.ew <no-reply@your-domain.com>');
  if (e.MAIL_REPLY_TO && !parseMailbox(e.MAIL_REPLY_TO)) problems.push('MAIL_REPLY_TO: must be a valid mailbox');
  const vapid = [e.VAPID_PUBLIC_KEY, e.VAPID_PRIVATE_KEY, e.VAPID_SUBJECT];
  if (vapid.some(Boolean) && !vapid.every(Boolean))
    problems.push('VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT: set all three or none');
  if (e.VAPID_PUBLIC_KEY && !/^[A-Za-z0-9_-]{87}$/.test(e.VAPID_PUBLIC_KEY))
    problems.push('VAPID_PUBLIC_KEY: must be the 87-character base64url key (npm run push:keys)');
  if (e.VAPID_PRIVATE_KEY && !/^[A-Za-z0-9_-]{43}$/.test(e.VAPID_PRIVATE_KEY))
    problems.push('VAPID_PRIVATE_KEY: must be the 43-character base64url key (npm run push:keys)');
  if (e.VAPID_SUBJECT && !/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(e.VAPID_SUBJECT))
    problems.push('VAPID_SUBJECT: must be mailto:you@example.com or an https URL');
  if (!!e.SMTP_USER !== !!e.SMTP_PASS) problems.push('SMTP_USER and SMTP_PASS: set both or neither');
  if (e.MAIL_DRIVER === 'smtp') for (const k of smtpMissing) problems.push(`${k}: required when MAIL_DRIVER=smtp`);

  if (isProd) {
    if (e.STRICT_ADMIN_NETWORK && !e.ADMIN_ALLOW_ANY_IP && 'entries' in adminIps && adminIps.entries.length === 0)
      problems.push(
        'ADMIN_ALLOWED_IPS: required in production while STRICT_ADMIN_NETWORK=true (list your office / VPN addresses, or set ADMIN_ALLOW_ANY_IP=true to accept the risk explicitly)',
      );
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
    if (e.ENCRYPTION_KEY && looksLikePlaceholder(e.ENCRYPTION_KEY))
      problems.push('ENCRYPTION_KEY: looks like a placeholder; generate a real one (npm run secrets:generate)');
    if (e.ENCRYPTION_KEYRING && looksLikePlaceholder(e.ENCRYPTION_KEYRING.replace(/[,:]/g, '')))
      problems.push('ENCRYPTION_KEYRING: looks like a placeholder; generate real keys (npm run secrets:generate)');
    if (e.PASSWORD_PEPPER && looksLikePlaceholder(e.PASSWORD_PEPPER))
      problems.push('PASSWORD_PEPPER: looks like a placeholder; generate a real one (npm run secrets:generate)');
    if (e.PASSWORD_PEPPERS && looksLikePlaceholder(e.PASSWORD_PEPPERS.replace(/[,:]/g, '')))
      problems.push('PASSWORD_PEPPERS: looks like a placeholder; generate real secrets (npm run secrets:generate)');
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
  // The key and pepper rings: every master key must be 32 random-looking bytes (not a repeated byte or a pattern). Messages never contain values.
  const keyring = Keyring.parse({ keyring: e.ENCRYPTION_KEYRING, active: e.ENCRYPTION_ACTIVE, legacy: e.ENCRYPTION_KEY });
  if (typeof keyring === 'string') problems.push(`ENCRYPTION_KEY / ENCRYPTION_KEYRING: ${keyring}`);
  const peppers = PepperRing.parse({ peppers: e.PASSWORD_PEPPERS, active: e.PASSWORD_PEPPER_ACTIVE, legacy: e.PASSWORD_PEPPER });
  if (typeof peppers === 'string') problems.push(`PASSWORD_PEPPER / PASSWORD_PEPPERS: ${peppers}`);
  const stunUrls = e.MEET_STUN_URLS === undefined ? [...DEFAULT_STUN] : parseIceUrls(e.MEET_STUN_URLS, 'stun');
  if ('problem' in stunUrls) problems.push(`MEET_STUN_URLS: ${stunUrls.problem}`);
  const turnUrls = parseIceUrls(e.MEET_TURN_URLS, 'turn');
  if ('problem' in turnUrls) problems.push(`MEET_TURN_URLS: ${turnUrls.problem}`);
  if (!!e.MEET_TURN_URLS !== !!e.MEET_TURN_SECRET) problems.push('MEET_TURN_URLS and MEET_TURN_SECRET: set both or neither');
  if (e.MEET_TURN_SECRET && e.MEET_TURN_SECRET.length < 16) problems.push('MEET_TURN_SECRET: must be at least 16 characters');
  if (e.MEET_TURN_SECRET && isProd && looksLikePlaceholder(e.MEET_TURN_SECRET)) problems.push('MEET_TURN_SECRET: looks like a placeholder');
  if (!!e.MEET_CLOUDFLARE_TURN_KEY_ID !== !!e.MEET_CLOUDFLARE_TURN_API_TOKEN)
    problems.push('MEET_CLOUDFLARE_TURN_KEY_ID and MEET_CLOUDFLARE_TURN_API_TOKEN: set both or neither');
  if (e.MEET_CLOUDFLARE_TURN_KEY_ID && !CLOUDFLARE_KEY_ID.test(e.MEET_CLOUDFLARE_TURN_KEY_ID))
    problems.push('MEET_CLOUDFLARE_TURN_KEY_ID: must be the 32-character TURN key id (letters a-f and digits)');
  if (e.MEET_CLOUDFLARE_TURN_API_TOKEN && e.MEET_CLOUDFLARE_TURN_API_TOKEN.length < 32)
    problems.push('MEET_CLOUDFLARE_TURN_API_TOKEN: looks too short to be the API token');
  if (e.MEET_CLOUDFLARE_TURN_KEY_ID && e.MEET_TURN_URLS)
    problems.push('MEET_CLOUDFLARE_TURN_* and MEET_TURN_*: choose one relay, Cloudflare or your own');
  if (problems.length) return fail(problems);

  const { TRUST_PROXY: _tp, ...rest } = e;
  return {
    ...rest,
    isProd,
    isTest: e.NODE_ENV === 'test',
    origins,
    cookieSecure: e.COOKIE_SECURE ?? isProd,
    encryptionKey: keyring as Keyring,
    peppers: peppers as PepperRing,
    PASSWORD_PEPPER: (peppers as PepperRing).active,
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
    faceVerification: (e.FACE_VERIFICATION ?? (e.NODE_ENV === 'test' ? 'off' : 'on')) === 'on',
    geoCountryHeader:
      (e.GEO_COUNTRY_HEADER ?? 'cf-ipcountry').toLowerCase() === 'off' ? null : (e.GEO_COUNTRY_HEADER ?? 'cf-ipcountry').toLowerCase(),
    meet: {
      stun: stunUrls as string[],
      turn: e.MEET_TURN_URLS && e.MEET_TURN_SECRET ? { urls: turnUrls as string[], secret: e.MEET_TURN_SECRET } : null,
      cloudflare:
        e.MEET_CLOUDFLARE_TURN_KEY_ID && e.MEET_CLOUDFLARE_TURN_API_TOKEN
          ? { keyId: e.MEET_CLOUDFLARE_TURN_KEY_ID, apiToken: e.MEET_CLOUDFLARE_TURN_API_TOKEN }
          : null,
    },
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
