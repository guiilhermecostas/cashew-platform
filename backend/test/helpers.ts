import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authenticator } from 'otplib';
import { expect } from 'vitest';
import type { PayoutAccountRequestBody } from '@cashew/shared';
import { sha256 } from '../src/lib/crypto.js';
import { loadEnv, type Env } from '../src/config/env.js';
import type { Db } from '../src/db/client.js';
import { buildApp, type BuildOptions } from '../src/app.js';
import { GatewayRegistry } from '../src/modules/gateway/registry.js';
import type { StripeApi, StripeClientFactory } from '../src/modules/gateway/stripe.js';
import { ConsoleMailer, type MailMessage, type Mailer } from '../src/lib/mailer.js';
import { approveKyc as approveKycService } from '../src/modules/kyc/service.js';
import { insertPayoutAccount } from '../src/modules/payout-accounts/accounts.js';
import { appUrl, createTestDatabase, type TestDatabase } from './support/pg.js';

export const ORIGIN = 'http://localhost:5173';

/**
 * The development mailer, plus a way to wait for the messages still being written. The routes send mail in the background (a slow mail provider must
 * never slow a request down), so a test that reads the mailbox right after a response would race the insert: every test client waits for the mailer
 * to be idle after each request, which makes "request, then read the mailbox" deterministic.
 */
class TrackedMailer extends ConsoleMailer {
  private inflight = new Set<Promise<void>>();
  override send(m: MailMessage): Promise<void> {
    const p = super.send(m);
    this.inflight.add(p);
    void p.then(
      () => this.inflight.delete(p),
      () => this.inflight.delete(p),
    );
    return p;
  }
  async idle(): Promise<void> {
    while (this.inflight.size) await Promise.allSettled([...this.inflight]);
  }
}
const trackers = new WeakMap<FastifyInstance, TrackedMailer>();
const mailIdle = (app: FastifyInstance) => trackers.get(app)?.idle() ?? Promise.resolve();

/**
 * Runs a statement as the superuser with triggers disabled for that transaction: how a test changes what even the owner is not supposed to touch
 * (append-only rows: the ledger, the audit trail) or what the application role has no privilege for. The application never does this.
 */
export const tamper = (t: Pick<TestCtx, 'admin'>, sql: string, ...params: (string | number | null)[]) =>
  t.admin.tx(async () => {
    await t.admin.run('SET LOCAL session_replication_role = replica');
    return t.admin.run(sql, ...params);
  });

/** A complete, valid PRODUCTION configuration (random secrets). `DATABASE_URL` is only validated: tests hand the app its own database connection. */
/** A folder with a minimal built web app: production refuses to start without one (WEB_DIST). */
const fakeWebDist = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cashew-test-web-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Cash.ew</title>');
  return dir;
};
export const prodEnv = (over: Record<string, string> = {}): Record<string, string> => ({
  WEB_DIST: fakeWebDist(),
  NODE_ENV: 'production',
  HOST: '0.0.0.0',
  APP_ORIGIN: 'https://pay.example.test',
  TRUST_PROXY: '1',
  DATABASE_URL: `postgresql://cashew_app.abcdefghijklmnop:${randomBytes(18).toString('base64url')}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require`,
  MAIL_DRIVER: 'smtp',
  SMTP_HOST: 'smtp.provider.test',
  SMTP_PORT: '587',
  MAIL_FROM: 'Cash.ew <no-reply@pay.example.test>',
  ...over,
});
export const STRONG = 'correct-horse-battery-staple-42';

export interface TestCtx {
  app: FastifyInstance;
  /** The application role's connection (what the server uses): least privilege, Row Level Security, append-only tables. */
  db: Db;
  /** The superuser of the throw-away cluster, on the same database: for what the application role must NOT be able to do. */
  admin: Db;
  env: Env;
  /** The database itself (name, a way to open further application connections = further "server instances"). */
  database: TestDatabase;
}

/** Dummy credentials for tests only (right prefixes, not real keys). They only ever reach the injected fake Stripe client. */
export const STRIPE_ENV = {
  STRIPE_TEST_SECRET_KEY: 'sk_test_unit0001',
  STRIPE_TEST_PUBLISHABLE_KEY: 'pk_test_unit0001',
  STRIPE_TEST_WEBHOOK_SECRET: 'whsec_unit_test_secret',
  STRIPE_LIVE_SECRET_KEY: 'sk_live_unit0001',
  STRIPE_LIVE_PUBLISHABLE_KEY: 'pk_live_unit0001',
  STRIPE_LIVE_WEBHOOK_SECRET: 'whsec_unit_live_secret',
} as const;

/**
 * A fresh, real PostgreSQL database (cloned from the migrated template, ~0.2 s) and an app on it, connected as the application role.
 * `stripe`: a fake Stripe client; the gateways are then built from the Stripe env vars in `extra` (use STRIPE_ENV) with that client.
 * `database`: reuse the database of another `makeApp` (a second server instance on the same data).
 */
export async function makeApp(
  extra: Record<string, string> = {},
  opts: {
    stripe?: StripeApi;
    /** A factory instead of one fake: the registry then builds a client per secret key (tests of the console's acquirer keys). */
    stripeFactory?: StripeClientFactory;
    acquirer?: BuildOptions['acquirer'];
    webhooks?: BuildOptions['webhooks'];
    mailer?: Mailer;
    database?: TestDatabase;
    /** A fake for the call to the browsers' push services (no test touches the network). */
    pushFetch?: typeof fetch;
  } = {},
): Promise<TestCtx> {
  const database = opts.database ?? (await createTestDatabase());
  const env = loadEnv({
    NODE_ENV: 'test',
    APP_ORIGIN: ORIGIN,
    DATABASE_URL: appUrl(database.name),
    UPLOAD_DIR: `/tmp/cashew-test-${randomBytes(4).toString('hex')}`,
    ...(database.secrets ??= {
      ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      PASSWORD_PEPPER: randomBytes(32).toString('base64url'),
    }),
    ...extra,
  } as NodeJS.ProcessEnv);
  const db = database.connectApp();
  const tracked = opts.mailer || env.isProd || env.smtp ? null : new TrackedMailer(db, env, { info: () => undefined });
  const gateways = opts.stripeFactory
    ? GatewayRegistry.fromEnv(env, opts.stripeFactory)
    : opts.stripe
      ? GatewayRegistry.fromEnv(env, () => opts.stripe!)
      : undefined;
  const app = await buildApp(env, {
    db,
    ...(gateways ? { gateways } : {}),
    ...(opts.webhooks ? { webhooks: opts.webhooks } : {}),
    ...(opts.acquirer ? { acquirer: opts.acquirer } : {}),
    ...(opts.pushFetch ? { pushFetch: opts.pushFetch } : {}),
    ...((opts.mailer ?? tracked) ? { mailer: (opts.mailer ?? tracked)! } : {}),
  });
  if (tracked) trackers.set(app, tracked);
  // The anti-takeover waits (a wallet's cooling-off, the pause after a password / two-factor change) are OFF in the test database: nearly every test
  // signs up, turns two-factor on and withdraws within seconds. The tests of those rules (withdrawal-security.test.ts) switch them on explicitly.
  await db.run('UPDATE payout_settings SET wallet_cooloff_hours = 0, security_pause_hours = 0 WHERE id = 1');
  return { app, db, admin: database.admin, env, database };
}

/** Minimal browser-like client: keeps the session cookie and CSRF token, sends the Origin header like a real browser. */
export class Client {
  cookie: string | null = null;
  csrf: string | null = null;
  constructor(
    private app: FastifyInstance,
    private opts: { origin?: string | null; ip?: string } = {},
  ) {}

  async req(method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT', url: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { ...headers };
    if (this.opts.origin !== null && method !== 'GET') h.origin = this.opts.origin ?? ORIGIN;
    if (this.cookie) h.cookie = this.cookie;
    if (this.csrf && !('x-csrf-token' in h)) h['x-csrf-token'] = this.csrf;
    // A withdrawal request needs an Idempotency-Key: every call gets a fresh one unless the test sets its own.
    if (method === 'POST' && url === '/api/payouts' && !('idempotency-key' in h)) h['idempotency-key'] = randomBytes(16).toString('hex');
    const res = await this.app.inject({
      method,
      url,
      headers: h,
      remoteAddress: this.opts.ip,
      ...(body !== undefined ? { payload: body as object } : {}),
    });
    await mailIdle(this.app);
    const sc = ([] as string[]).concat((res.headers['set-cookie'] as string | string[] | undefined) ?? []);
    for (const c of sc) {
      const [pair] = c.split(';');
      if (!pair) continue;
      const [name, value] = pair.split('=') as [string, string];
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(c) || value === '') this.cookie = null;
      else this.cookie = `${name}=${value}`;
    }
    const json = res.body ? safeJson(res.body) : null;
    if (json?.session?.csrfToken) this.csrf = json.session.csrfToken;
    if (json?.csrfToken) this.csrf = json.csrfToken;
    return { status: res.statusCode, body: json, headers: res.headers, setCookie: sc };
  }
  get = (url: string) => this.req('GET', url);
  post = (url: string, body?: unknown, h?: Record<string, string>) => this.req('POST', url, body ?? {}, h);
  put = (url: string, body?: unknown) => this.req('PUT', url, body ?? {});
  patch = (url: string, body?: unknown) => this.req('PATCH', url, body ?? {});
  del = (url: string) => this.req('DELETE', url);
  /** Raw bytes of a download (JSON helpers above would try to parse them). */
  async raw(url: string) {
    const res = await this.app.inject({ method: 'GET', url, headers: this.cookie ? { cookie: this.cookie } : {} });
    await mailIdle(this.app);
    return { status: res.statusCode, body: res.rawPayload, headers: res.headers };
  }
}
const safeJson = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

let n = 0;
export const uniqueEmail = () => `user${++n}-${randomBytes(3).toString('hex')}@example.com`;
export const signupBody = (email = uniqueEmail(), over: Record<string, unknown> = {}) => ({
  firstName: 'Ada',
  lastName: 'Lovelace',
  email,
  phone: '+14155550134',
  password: STRONG,
  acceptTerms: true,
  ...over,
});

/** Step 1 of sign-up. */
export const startSignup = (c: Client, body: Record<string, unknown> = signupBody()) => c.post('/api/auth/signup/start', body);

/** The 6-digit code from the newest sign-up e-mail sent to `to` (what a user would read in their inbox). */
export const signupCode = async (t: TestCtx, to: string): Promise<string> => {
  const r = await t.db.one<{ body: string }>(
    "SELECT body FROM dev_outbox WHERE to_addr = ? AND subject LIKE '% is your Cash.ew verification code' ORDER BY seq DESC LIMIT 1",
    to,
  );
  const code = r?.body.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error('no sign-up code mail found');
  return code;
};

/** Full sign-up: start → read the code from the mailbox → verify. The account is created and the client is signed in. */
export async function signedUp(t: TestCtx, over: Record<string, unknown> = {}) {
  const c = new Client(t.app);
  const body = signupBody(undefined, over);
  const s = await startSignup(c, body);
  if (s.status !== 201) throw new Error(`signup start failed: ${JSON.stringify(s.body)}`);
  const r = await c.post('/api/auth/signup/verify', {
    registrationId: s.body.registrationId,
    code: await signupCode(t, body.email as string),
  });
  if (r.status !== 201) throw new Error(`signup verify failed: ${JSON.stringify(r.body)}`);
  return { c, email: body.email as string, password: body.password as string, session: r.body.session };
}

export const lastMailLink = async (t: TestCtx, to: string): Promise<string> => {
  const r = await t.db.one<{ links: string }>('SELECT links FROM dev_outbox WHERE to_addr = ? ORDER BY seq DESC LIMIT 1', to);
  const link = (JSON.parse(r?.links ?? '[]') as string[])[0];
  if (!link) throw new Error('no mail link found');
  return link;
};
/** The one-time token of an e-mail link: in the URL fragment (`#token=…`) since AUDIT-HTTP-16; links sent before that used `?token=…`. */
export const tokenFrom = (link: string) => {
  const u = new URL(link);
  return new URLSearchParams(u.hash.replace(/^#/, '')).get('token') ?? u.searchParams.get('token')!;
};

// ── KYC / money helpers ────────────────────────────────────────────────────
export const verifyEmail = (t: TestCtx, email: string) =>
  t.db.run('UPDATE users SET email_verified_at = ? WHERE lower(email) = lower(?)', new Date().toISOString(), email);
export const reauth = (c: Client, password = STRONG) => c.post('/api/auth/reauth', { password });

/** Builds a multipart/form-data body (fields first, then the file) for app.inject. */
export function multipart(fields: Record<string, string>, file?: { name: string; type: string; data: Buffer; field?: string }) {
  const boundary = `----cashew${randomBytes(8).toString('hex')}`;
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields))
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  if (file)
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field ?? 'file'}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
      ),
      file.data,
      Buffer.from('\r\n'),
    );
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

export const PDF = (marker = 'plain') =>
  Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(`%% ${marker}\n`), Buffer.alloc(64, 0x20), Buffer.from('%%EOF\n')]);
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

export const KYC_BUSINESS = { businessType: 'individual', country: 'US' } as const;
export const KYC_DETAILS = {
  businessType: 'individual',
  legalFirstName: 'Ada',
  legalLastName: 'Lovelace',
  dateOfBirth: '1990-05-17',
  addressLine1: '12 Analytical Way',
  city: 'London',
  postalCode: 'N1 9GU',
} as const;
/** Valid wallets (public token contracts: well-formed addresses that belong to nobody in particular). */
export const TRON_WALLET = { network: 'tron', name: 'Main wallet', address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' } as const;
export const ETH_WALLET = { network: 'ethereum', name: 'Treasury', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7' } as const;
export const SOL_WALLET = { network: 'solana', name: 'Solana wallet', address: 'So11111111111111111111111111111111111111112' } as const;

/** A valid choice per slot for the default test country (US): one file each. Tests of other countries pass `kind` / `side` explicitly. */
const US_CHOICE: Record<string, { kind: string; side: string }> = {
  identity_document: { kind: 'passport', side: 'single' },
  proof_of_address: { kind: 'utility_bill', side: 'single' },
  company_registration: { kind: 'formation_document', side: 'single' },
  company_tax_registration: { kind: 'ein_letter', side: 'single' },
};
export async function uploadDoc(
  c: Client,
  type: string,
  data: Buffer,
  opts: {
    name?: string;
    mime?: string;
    field?: string;
    /** Defaults to the US choice for the slot; `null` leaves the field out of the form. */
    kind?: string | null;
    side?: string | null;
    /** Extra form fields (to test that unknown fields are refused). */
    extra?: Record<string, string>;
  } = {},
) {
  const d = US_CHOICE[type] ?? { kind: 'passport', side: 'single' };
  const fields: Record<string, string> = { type, ...(opts.extra ?? {}) };
  if (opts.kind !== null) fields.kind = opts.kind ?? d.kind;
  if (opts.side !== null) fields.side = opts.side ?? d.side;
  const m = multipart(fields, { name: opts.name ?? 'scan.pdf', type: opts.mime ?? 'application/pdf', data, field: opts.field });
  return c.req('POST', '/api/kyc/documents', m.payload, m.headers);
}

/** Fills all four wizard steps (individual / US) so the account is ready to submit. */
export async function completeKyc(c: Client) {
  expect200(await c.put('/api/kyc/business', KYC_BUSINESS));
  expect200(await c.put('/api/kyc/details', KYC_DETAILS));
  for (const type of ['identity_document', 'proof_of_address']) {
    const r = await uploadDoc(c, type, PDF(type));
    if (r.status !== 201) throw new Error(`upload failed ${JSON.stringify(r.body)}`);
  }
  const r = await c.post('/api/kyc/payout-accounts', TRON_WALLET);
  if (r.status !== 201) throw new Error(`wallet failed ${JSON.stringify(r.body)}`);
}
function expect200(r: { status: number; body: unknown }) {
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}

/** A signed-up user whose email is verified and whose KYC is approved (via the same service the dev routes use). */
export async function approvedUser(t: TestCtx) {
  const u = await signedUp(t);
  await verifyEmail(t, u.email);
  await approveKyc(t, u.session.account.id);
  return u;
}
export async function approveKyc(t: TestCtx, accountId: string) {
  await approveKycService(t.app.ctx, accountId, 'script'); // same transaction as production: also approves the accounts added in the verification wizard
}
/** An APPROVED payout account (wallet), created through the same service as production (the Settings flow needs two factors + a review; tests skip that). */
export function addApprovedWallet(t: TestCtx, accountId: string, body: PayoutAccountRequestBody = TRON_WALLET) {
  return insertPayoutAccount(t.app.ctx, { accountId, body, status: 'approved', reviewedBy: 'test' });
}
/** The platform's EUR→USD rate (1 EUR = 1.085 USD by default): EUR balances cannot be withdrawn without one. */
export const setEurRate = (t: TestCtx, ppm: number | null = 1_085_000) =>
  t.db.run(
    'UPDATE payout_settings SET eur_usd_rate_ppm = ?, rate_updated_at = ? WHERE id = 1',
    ppm,
    ppm === null ? null : new Date().toISOString(),
  );
/** The platform's BRL→USD rate (1 BRL = 0.18 USD by default): BRL balances cannot be withdrawn without one. */
export const setBrlRate = (t: TestCtx, ppm: number | null = 180_000) =>
  t.db.run(
    'UPDATE payout_settings SET brl_usd_rate_ppm = ?, rate_updated_at = ? WHERE id = 1',
    ppm,
    ppm === null ? null : new Date().toISOString(),
  );
export const addLedger = (
  t: TestCtx,
  accountId: string,
  mode: 'test' | 'live',
  currency: 'USD' | 'EUR' | 'BRL',
  amount: number,
  availableOn = new Date(Date.now() - 1000),
) =>
  // A staff-style adjustment: the application role is not allowed to write one (migration 0011), so the test does it as the owner.
  t.admin.run(
    "INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,'adjustment','test',?,?)",
    accountId,
    mode,
    currency,
    amount,
    availableOn.toISOString(),
    new Date().toISOString(),
  );

// ── payment sessions / public API ──────────────────────────────────────────
/** Creates an API key through the dashboard (live keys need an approved account + a fresh password confirmation) and returns the secret. */
export async function createApiKey(c: Client, mode: 'test' | 'live' = 'test', password = STRONG): Promise<string> {
  if (mode === 'live') await c.post('/api/auth/reauth', { password });
  const r = await c.post('/api/developers/keys', { name: `k-${mode}`, mode });
  if (r.status !== 201) throw new Error(`key creation failed ${JSON.stringify(r.body)}`);
  return r.body.secret as string;
}

/** A machine client: `Authorization: Bearer <secret>`, no cookies, no Origin — exactly what a merchant's server sends. */
export class ApiClient {
  constructor(
    private app: FastifyInstance,
    public secret: string | null,
    private opts: { ip?: string } = {},
  ) {}
  async req(method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { ...headers };
    if (this.secret && !('authorization' in h)) h.authorization = `Bearer ${this.secret}`;
    const res = await this.app.inject({
      method,
      url,
      headers: h,
      remoteAddress: this.opts.ip,
      ...(body !== undefined ? { payload: body as object } : {}),
    });
    await mailIdle(this.app);
    return { status: res.statusCode, body: res.body ? safeJson(res.body) : null, headers: res.headers, raw: res.body };
  }
  get = (url: string, h?: Record<string, string>) => this.req('GET', url, undefined, h);
  post = (url: string, body?: unknown, h?: Record<string, string>) => this.req('POST', url, body ?? {}, h);
}

// ── payout accounts (Settings > Payouts) ───────────────────────────────────

/** Turns two-factor authentication on through the real endpoints and returns the secret (the session is rotated by the API). */
export async function enableMfa(c: Client, password = STRONG): Promise<string> {
  await c.post('/api/auth/reauth', { password });
  const s = await c.post('/api/account/mfa/setup');
  const e = await c.post('/api/account/mfa/enable', { code: authenticator.generate(s.body.secret) });
  if (e.status !== 200) throw new Error(`mfa enable failed ${JSON.stringify(e.body)}`);
  return s.body.secret as string;
}
/** A valid authenticator code that has NOT been used yet: replay protection is reset to an old time step first (use the same code twice to test replay). */
export async function freshTotp(t: TestCtx, email: string, secret: string): Promise<string> {
  await t.db.run('UPDATE users SET mfa_last_step = ? WHERE lower(email) = lower(?)', Math.floor(Date.now() / 30_000) - 10, email);
  return authenticator.generate(secret);
}
/** The 6-digit code of the newest payout-account e-mail sent to `to` (what the user reads in their inbox). */
export async function payoutCode(t: TestCtx, to: string): Promise<string> {
  const r = await t.db.one<{ subject: string }>(
    "SELECT subject FROM dev_outbox WHERE to_addr = ? AND subject LIKE '% is your Cash.ew payout wallet code' ORDER BY seq DESC LIMIT 1",
    to,
  );
  const code = r?.subject.match(/^(\d{6}) /)?.[1];
  if (!code) throw new Error('no payout account code mail found');
  return code;
}
/**
 * What was e-mailed to an address. Notices are sent in the background after the response has gone (the request does not wait for them), so reading the
 * mailbox right away can beat the last one: the helper reads again until the count has not moved for a moment (at least ~120 ms, at most ~2.4 s).
 */
export async function mailsTo(t: TestCtx, to: string) {
  const read = () =>
    t.db.all<{ subject: string; body: string; html: string | null }>(
      'SELECT subject, body, html FROM dev_outbox WHERE to_addr = ? ORDER BY seq',
      to,
    );
  let rows = await read();
  for (let stable = 0, i = 0; stable < 3 && i < 60; i++) {
    await new Promise((r) => setTimeout(r, 40));
    const next = await read();
    stable = next.length === rows.length ? stable + 1 : 0;
    rows = next;
  }
  return rows;
}
export const requestRowFor = (t: TestCtx, requestId: string) =>
  t.db.one<{ id: string; details_enc: string; code_hash: string; attempts: number; sends: number }>(
    'SELECT * FROM payout_account_requests WHERE id = ?',
    sha256(requestId),
  );

/** A signed-in user with a verified e-mail, approved KYC and two-factor authentication on: allowed to add payout accounts. */
export async function payoutReadyUser(t: TestCtx, opts: { mfa?: boolean } = {}) {
  const u = await signedUp(t);
  await verifyEmail(t, u.email);
  await approveKyc(t, u.session.account.id);
  const secret = opts.mfa === false ? null : await enableMfa(u.c, u.password);
  return { ...u, accountId: u.session.account.id as string, secret: secret as string };
}
/** Step A + B through the API with fresh codes: returns the created (in_review) payout account id. */
export async function addPayoutAccount(
  t: TestCtx,
  u: Awaited<ReturnType<typeof payoutReadyUser>>,
  body: PayoutAccountRequestBody = TRON_WALLET,
): Promise<string> {
  await reauth(u.c, u.password);
  const start = await u.c.post('/api/payout-accounts/requests', body);
  if (start.status !== 201) throw new Error(`start failed ${JSON.stringify(start.body)}`);
  const done = await u.c.post(`/api/payout-accounts/requests/${start.body.requestId}/confirm`, {
    emailCode: await payoutCode(t, u.email),
    totpCode: await freshTotp(t, u.email, u.secret),
  });
  if (done.status !== 200) throw new Error(`confirm failed ${JSON.stringify(done.body)}`);
  return done.body.accountId as string;
}

/**
 * A LIVE (or test) withdrawal request the way the dashboard sends it: a recent password confirmation, a fresh authenticator code and an Idempotency-Key.
 * `u` is a `payoutReadyUser`; the wallet and the amounts come from `body`.
 */
export async function withdraw(
  t: TestCtx,
  u: { c: Client; email: string; password: string; secret: string },
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  await reauth(u.c, u.password);
  const code = body.mode === 'live' ? { totpCode: await freshTotp(t, u.email, u.secret) } : {};
  return u.c.post('/api/payouts', { ...code, ...body }, headers);
}
