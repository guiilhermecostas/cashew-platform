import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { randomBytes } from 'node:crypto';
import type { ApiError } from '@cashew/shared';
import { fastifyTrustProxy, type Env } from './config/env.js';
import type { Db } from './db/client.js';
import { dbFromEnv } from './db/connect.js';
import { assertSchemaCurrent } from './db/migrate.js';
import { AuditService } from './lib/audit.js';
import { startAuditVerifier } from './lib/audit-verifier.js';
import { setProcessKeyring } from './lib/keyring.js';
import { startMaintenance } from './lib/retention.js';
import { ConsoleMailer, type Mailer } from './lib/mailer.js';
import { SmtpMailer } from './lib/smtp-mailer.js';
import { AppError, zodFields } from './lib/errors.js';
import { SessionService } from './lib/session.js';
import type { Ctx } from './lib/context.js';
import { SAFE_METHODS, authenticateRequest } from './plugins/guards.js';
import { healthRoutes } from './plugins/health.js';
import { geoRoutes } from './modules/geo/routes.js';
import { registerBuildId } from './plugins/build-id.js';
import { teamRoutes } from './modules/team/routes.js';
import { chargebackRoutes } from './modules/chargebacks/routes.js';
import { reserveRoutes } from './modules/reserves/routes.js';
import { releaseDueReserves } from './modules/reserves/service.js';
import { registerTeamAccess } from './plugins/team-access.js';
import { clientKey } from './lib/client-key.js';
import { registerBodyGuards } from './plugins/body-guards.js';
import { cspReportRoutes } from './plugins/csp-report.js';
import { securityTxtRoutes } from './plugins/security-txt.js';
import { CampaignWorker } from './modules/campaigns/worker.js';
import { consentRoutes } from './modules/campaigns/consent-routes.js';
import { notificationRoutes } from './modules/notifications/routes.js';
import { PushService } from './modules/push/service.js';
import { pushRoutes } from './modules/push/routes.js';
import { registerSecurityHeaders } from './plugins/security-headers.js';
import { isMachinePath, registerWeb } from './plugins/web.js';
import { authRoutes } from './modules/auth/routes.js';
import { accountRoutes } from './modules/account/routes.js';
import { kycRoutes } from './modules/kyc/routes.js';
import { faceRoutes } from './modules/face-verification/routes.js';
import { adminRoutes } from './modules/admin/routes.js';
import { MeetFiles } from './modules/meet/files.js';
import { MeetHub } from './modules/meet/hub.js';
import { meetGuestRoutes } from './modules/meet/routes.js';
import { StaffSessionService } from './modules/admin/session.js';
import { payoutAccountRoutes } from './modules/payout-accounts/routes.js';
import { paymentRoutes } from './modules/payments/routes.js';
import { kpiRoutes } from './modules/kpi/routes.js';
import { developerRoutes } from './modules/developers/routes.js';
import { pixOutRoutes } from './modules/pix-out/routes.js';
import { devRoutes } from './modules/dev/routes.js';
import { GatewayRegistry } from './modules/gateway/registry.js';
import { AcquirerStore } from './modules/acquirer/store.js';
import { checkoutRoutes } from './modules/checkout/routes.js';
import { v1Routes } from './modules/checkout/v1-routes.js';
import { webhookRoutes } from './modules/checkout/webhook-routes.js';
import { sweepExpired } from './modules/checkout/service.js';
import { sweepMbway } from './modules/checkout/mbway.js';
import { sweepPix } from './modules/checkout/pix.js';
import { pixChargeRoutes } from './modules/checkout/pix-routes.js';
import { buildLoggerOptions } from './lib/logger.js';
import { syncOpenPayouts } from './modules/payments/payouts.js';
import { WebhookDispatcher, type DispatcherOptions } from './modules/webhooks/dispatcher.js';
import { createWebhookSender, type WebhookSender } from './modules/webhooks/sender.js';
import { webhookRoutes as endpointWebhookRoutes } from './modules/webhooks/routes.js';

/**
 * Socket and request deadlines (AUDIT-HTTP-17). Node's defaults let a client hold a connection while sending a body one byte at a time for five
 * minutes (slowloris). The request (headers + body) must arrive within 120 s (a video of up to 50 MB shared in a meeting needs about 3 Mbps; every other body is
 * a few KB), the headers within 15 s, a connection that is sending or receiving nothing is dropped
 * after 60 s. A connection that is IDLE between two requests (keep-alive) is kept 125 s: Render's edge proxy reuses idle connections to this server for up to
 * 75 s (and recommends 120 s), so a shorter value made it reuse a connection this server had just closed, which users saw as a sporadic "502 Bad Gateway"
 * (the old 65 s left a 10 s window). A connection serves at most 1 000 requests before it is recycled.
 */
export const SERVER_TIMEOUTS = {
  requestTimeout: 120_000,
  headersTimeout: 15_000,
  connectionTimeout: 60_000,
  keepAliveTimeout: 125_000,
  maxRequestsPerSocket: 1_000,
} as const;

export interface BuildOptions {
  db?: Db;
  mailer?: Mailer;
  /** Tests inject gateways backed by a fake Stripe client. */
  gateways?: GatewayRegistry;
  /** How often the credentials saved in the staff console are re-checked for a change made by another instance. Default 15 s; 0 = no timer (tests). */
  acquirer?: { intervalMs?: number };
  /** E-mail campaign queue. `intervalMs` 0 = no background timer (tests drive `app.campaigns.tick(now)`); default 1 s. */
  campaigns?: { intervalMs?: number };
  /** Tests inject a fake for the call to the browsers' push services: no test ever touches the network. */
  pushFetch?: typeof fetch;
  webhooks?: {
    /** Tests inject a fake: no test ever touches the network. */
    sender?: WebhookSender;
    dispatcher?: DispatcherOptions;
    /** How often due deliveries are picked up. Default 5 s; 0 = no background timer (tests drive `app.webhooks.tick(now)` themselves). */
    intervalMs?: number;
  };
}

export async function buildApp(env: Env, opts: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: env.isTest ? false : buildLoggerOptions(env),
    // Which hops to trust is explicit (TRUST_PROXY): a bare `true` would believe a client-supplied X-Forwarded-For.
    trustProxy: fastifyTrustProxy(env.trustProxy),
    bodyLimit: 100 * 1024,
    requestTimeout: SERVER_TIMEOUTS.requestTimeout,
    connectionTimeout: SERVER_TIMEOUTS.connectionTimeout,
    keepAliveTimeout: SERVER_TIMEOUTS.keepAliveTimeout,
    maxRequestsPerSocket: SERVER_TIMEOUTS.maxRequestsPerSocket,
    // A well-formed id from the platform / a caller is kept (traceable end to end); anything else is replaced, so a log line cannot be forged.
    genReqId: (req) => {
      const given = req.headers['x-request-id'];
      return typeof given === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(given) ? given : randomBytes(8).toString('hex');
    },
  });

  app.server.headersTimeout = SERVER_TIMEOUTS.headersTimeout; // not a Fastify option: a property of Node's HTTP server

  // The server never changes the schema (its database role cannot): it checks that the database is at the schema this build expects.
  const db = opts.db ?? dbFromEnv(env);
  try {
    await assertSchemaCurrent(db);
  } catch (e) {
    if (!opts.db) await db.close();
    throw e;
  }
  setProcessKeyring(env.encryptionKey); // the few keyed hashes that need no `env` at hand (lockout keys…) read the ring from here
  const audit = new AuditService(db, env.encryptionKey);
  const mailer: Mailer =
    opts.mailer ?? (env.smtp ? new SmtpMailer(env.smtp, { origin: env.origins[0]!, log: app.log }) : new ConsoleMailer(db, env, app.log));
  const gateways = opts.gateways ?? GatewayRegistry.fromEnv(env);
  // The keys saved in the staff console (ADR-0019) are in memory BEFORE the first request: a server never answers with the wrong keys while it boots.
  gateways.attach(new AcquirerStore(db, env.encryptionKey), app.log);
  try {
    await gateways.reload();
  } catch (e) {
    if (!opts.db) await db.close();
    throw e;
  }
  const webhookSender = opts.webhooks?.sender ?? createWebhookSender(env);
  const ctx: Ctx = { env, db, audit, mailer, gateways, webhookSender, log: app.log };
  const webhooks = new WebhookDispatcher(ctx, opts.webhooks?.dispatcher);
  const sessions = new SessionService(db);
  const staffSessions = new StaffSessionService(db);
  app.decorate('ctx', ctx);
  app.decorate('sessions', sessions);
  app.decorate('webhooks', webhooks);
  const campaigns = new CampaignWorker(ctx);
  app.decorate('campaigns', campaigns);
  // The open meetings of the staff console (ADR-0038). In memory by design; every stream is ended first when the server stops, or closing would wait for them.
  const meet = new MeetHub();
  app.decorate('meet', meet);
  // The files shared in a meeting's chat (ADR-0043): encrypted on the disk, deleted with the meeting, and the directory emptied when the server starts (production:
  // one instance owns it; in development and tests several apps may share the folder, so none of them empties it).
  const meetFiles = new MeetFiles(env.UPLOAD_DIR);
  app.decorate('meetFiles', meetFiles);
  const push = new PushService(ctx, opts.pushFetch);
  app.decorate('push', push);
  meet.onRoomGone = (room) => void meetFiles.removeRoom(room);
  if (env.isProd) app.addHook('onReady', async () => meetFiles.purgeAll());
  app.addHook('preClose', async () => meet.closeAll());
  app.decorateRequest('auth', null);
  app.decorateRequest('staff', null);
  app.decorateRequest('apiKey', null);
  if (!env.isTest) {
    const g = gateways.describe();
    const from = gateways.sources();
    // Which gateway and where its keys come from (the console, the environment, nowhere): never the keys themselves.
    app.log.info({ test: g.test, live: g.live ?? 'not configured', testKeys: from.test, liveKeys: from.live }, 'payment gateways');
  }

  // ── security headers (CSP, HSTS, framing, caching of API responses): plugins/security-headers.ts ──
  await registerSecurityHeaders(app, env);
  registerBuildId(app);

  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: env.isTest ? 100_000 : 300,
    timeWindow: '1 minute',
    // One IPv6 /64 is ONE client (AUDIT-HTTP-01); the LRU is big enough that a flood of distinct addresses cannot evict everybody else's counters.
    keyGenerator: (req) => clientKey(req.ip),
    cache: 100_000,
    // Hashed build files are not an attack surface and one page load fetches dozens of them.
    allowList: (req) => req.url.startsWith('/assets/'),
    errorResponseBuilder: (_req, c) => {
      const body: ApiError = { error: { code: 'rate_limited', message: 'Too many requests. Please wait a moment and try again.' } };
      return Object.assign(new Error(body.error.message), { statusCode: c.statusCode, body });
    },
  });

  registerBodyGuards(app); // NUL bytes and absurd shapes in JSON bodies are a 400 before any route sees them (AUDIT-HTTP-03)
  app.addHook('onRequest', (req, reply) => authenticateRequest(req, reply, ctx, sessions));

  // Per-ACCOUNT ceilings on top of the per-network limits above (AUDIT-HTTP-01): a stolen session used from many networks, or several staff-less
  // scripts behind one account, cannot multiply the allowance. Generous for a person (and for the dashboard's polling), tight for a script.
  const accountReads = app.createRateLimit({
    max: env.ACCOUNT_READS_PER_MIN ?? (env.isTest ? 600_000 : 600),
    timeWindow: '1 minute',
    keyGenerator: (req) => `account:${req.auth?.account.id}:read`,
  });
  const accountWrites = app.createRateLimit({
    max: env.ACCOUNT_WRITES_PER_MIN ?? (env.isTest ? 120_000 : 120),
    timeWindow: '1 minute',
    keyGenerator: (req) => `account:${req.auth?.account.id}:write`,
  });
  app.addHook('onRequest', async (req) => {
    if (!req.auth) return;
    if (req.routeOptions.config.accountRate === 'own' && !SAFE_METHODS.has(req.method)) return; // a call counts its own requests (modules/meet)
    const r = await (SAFE_METHODS.has(req.method) ? accountReads : accountWrites)(req);
    if (!r.isAllowed && r.isExceeded)
      throw new AppError('rate_limited', 'Too many requests. Please wait a moment and try again.', 429, undefined, {
        'retry-after': String(r.ttlInSeconds),
      });
  });

  registerTeamAccess(app); // what each person on a merchant account may call: ONE table, fail closed (ADR-0026)

  // ── error handling: one envelope, no stack traces or internals leaked ───
  app.setErrorHandler((err: Error & { statusCode?: number; body?: ApiError; code?: string }, req, reply) => {
    const requestId = req.id;
    if (err.body) return reply.status(err.statusCode ?? 429).send({ error: { ...err.body.error, requestId } });
    if (err instanceof AppError) {
      if (err.headers) for (const [k, v] of Object.entries(err.headers)) reply.header(k, v);
      return reply
        .status(err.status)
        .send({ error: { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}), requestId } });
    }
    if (err instanceof ZodError)
      return reply
        .status(400)
        .send({ error: { code: 'validation_error', message: 'Please check the highlighted fields.', fields: zodFields(err), requestId } });
    if (err.statusCode === 413 || err.code === 'FST_ERR_CTP_BODY_TOO_LARGE')
      return reply.status(413).send({ error: { code: 'validation_error', message: 'Request is too large.', requestId } });
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500)
      return reply.status(err.statusCode).send({ error: { code: 'validation_error', message: 'Invalid request.', requestId } });
    req.log.error({ err, requestId }, 'unhandled error');
    return reply
      .status(500)
      .send({ error: { code: 'internal_error', message: 'Something went wrong on our side. Please try again.', requestId } });
  });
  // ── routes ──────────────────────────────────────────────────────────────
  await app.register(healthRoutes, { ctx });
  await app.register(cspReportRoutes, { env });
  await app.register(securityTxtRoutes, { env });
  app.get('/api/health', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async () => ({ status: 'ok' }));
  await app.register(geoRoutes, { prefix: '/api/geo' }); // public: the language a first-time visitor starts in (ADR-0033)
  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(notificationRoutes, { prefix: '/api/notifications' });
  await app.register(pushRoutes, { prefix: '/api/push' });
  await app.register(consentRoutes);
  await app.register(accountRoutes, { prefix: '/api/account' });
  await app.register(teamRoutes);
  await app.register(chargebackRoutes);
  await app.register(reserveRoutes);
  await app.register(adminRoutes, { prefix: '/api/admin', sessions: staffSessions });
  await app.register(meetGuestRoutes, { prefix: '/api/meet' }); // platform users invited to a meeting: nothing of the console (ADR-0039)
  await app.register(kycRoutes, { prefix: '/api/kyc' });
  await app.register(faceRoutes, { prefix: '/api/face' }); // public: the link in the e-mail (ADR-0031)
  await app.register(payoutAccountRoutes, { prefix: '/api/payout-accounts' });
  await app.register(paymentRoutes, { prefix: '/api' });
  await app.register(kpiRoutes, { prefix: '/api/kpi' });
  await app.register(developerRoutes, { prefix: '/api/developers' });
  await app.register(pixOutRoutes, { prefix: '/api/pix-out' });
  await app.register(endpointWebhookRoutes, { prefix: '/api/developers', dispatcher: webhooks });
  await app.register(checkoutRoutes, { prefix: '/api' });
  await app.register(pixChargeRoutes, { prefix: '/api' });
  await app.register(v1Routes, { prefix: '/v1' });
  await app.register(webhookRoutes, { prefix: '/webhooks' });
  if (!env.isProd) await app.register(devRoutes, { prefix: '/api/dev' });

  // The built web app (single origin) and its 404 / SPA-fallback handler; without it only the API answers.
  const web = await registerWeb(app, env);
  if (!web)
    app.setNotFoundHandler((req, reply) =>
      reply
        .status(404)
        .send({ error: { code: 'not_found', message: 'Not found.', ...(isMachinePath(req.url) ? { requestId: req.id } : {}) } }),
    );
  if (env.isProd && env.adminAllowedIps.length === 0) {
    if (env.ADMIN_ALLOW_ANY_IP)
      app.log.info("ADMIN_ALLOW_ANY_IP=true: the staff console answers from any address by the owner's explicit decision.");
    else
      app.log.warn(
        'SECURITY: ADMIN_ALLOWED_IPS is not set, so the staff console (/admin) answers from ANY address on the internet; only the password and the authenticator code protect it. ' +
          'Set ADMIN_ALLOWED_IPS to your office / VPN addresses, and STRICT_ADMIN_NETWORK=true to make the restriction mandatory (docs/environment.md). ' +
          'Set ADMIN_ALLOW_ANY_IP=true to silence this warning if open access is intended.',
      );
  }
  if (env.trustProxy === true && env.isProd)
    app.log.warn(
      'TRUST_PROXY=true trusts every X-Forwarded-For hop: a client can fake its IP. Use a hop count (e.g. 1) or the proxy addresses.',
    );

  const purge = setInterval(() => {
    sessions
      .purgeExpired()
      .then(() => staffSessions.purgeExpired())
      .catch((e) => app.log.warn({ e }, 'purge failed'));
  }, 3_600_000);
  purge.unref();
  // Open checkout sessions expire after 24 h (also lazily whenever one is read); the sweep also trims old idempotency keys/webhook events.
  const sweep = setInterval(() => {
    sweepExpired(ctx).catch((e) => app.log.warn({ e }, 'session sweep failed'));
    syncOpenPayouts(ctx) // payouts that reached paid / failed announce themselves (webhook outbox)
      .then(() => webhooks.purge()) // delivery log retention
      .catch((e) => app.log.warn({ e }, 'webhook maintenance failed'));
  }, 60_000);
  sweep.unref();
  // MB WAY attempts that are still waiting for the customer are checked with the payment partner every few seconds (a lost webhook never leaves
  // money unbooked); tests drive `sweepMbway(ctx, now)` themselves.
  const mbwaySweep = env.isTest ? null : setInterval(() => sweepMbway(ctx).catch((e) => app.log.warn({ e }, 'mbway sweep failed')), 15_000);
  mbwaySweep?.unref();
  // Same for Pix: a lost postback never leaves a payment unbooked, and a requested refund is followed until the bank confirms it; tests drive `sweepPix(ctx, now)`.
  const pixSweep = env.isTest ? null : setInterval(() => sweepPix(ctx).catch((e) => app.log.warn({ e }, 'pix sweep failed')), 15_000);
  pixSweep?.unref();
  // The phone alert of every paid sale (ADR-0045): due sales are sent every few seconds; tests drive `app.push.sweep(now)` themselves.
  const pushSweep = env.isTest ? null : setInterval(() => push.sweep().catch((e) => app.log.warn({ e }, 'push sweep failed')), 5_000);
  pushSweep?.unref();
  // Rolling reserves (ADR-0030): what has been held long enough is given back, every few minutes; tests drive `releaseDueReserves(ctx, now)` themselves.
  const reserveSweep = env.isTest
    ? null
    : setInterval(() => releaseDueReserves(ctx).catch((e) => app.log.warn({ e }, 'reserve release failed')), 5 * 60_000);
  reserveSweep?.unref();
  // Webhook delivery: picks up due deliveries (claims are atomic, so overlapping ticks or several processes never double-send).
  const dispatchEvery = opts.webhooks?.intervalMs ?? (env.isTest ? 0 : 5_000);
  const dispatch =
    dispatchEvery > 0
      ? setInterval(() => webhooks.tick().catch((e) => app.log.warn({ e }, 'webhook dispatch failed')), dispatchEvery)
      : null;
  dispatch?.unref();
  // E-mail campaigns: one pass per second hands the allowed number of messages to the mailer (limits live in marketing_settings).
  const campaignEvery = opts.campaigns?.intervalMs ?? (env.isTest ? 0 : 1_000);
  const campaignTimer =
    campaignEvery > 0
      ? setInterval(() => campaigns.tick().catch((e) => app.log.warn({ e }, 'campaign queue failed')), campaignEvery)
      : null;
  campaignTimer?.unref();
  // Credentials changed in the console by another instance: picked up within seconds (a failure keeps the gateways in use).
  const acquirerEvery = opts.acquirer?.intervalMs ?? (env.isTest ? 0 : 15_000);
  const acquirerPoll = acquirerEvery > 0 ? setInterval(() => void gateways.refresh(), acquirerEvery) : null;
  acquirerPoll?.unref();
  // Retention jobs and the audit-trail verifier (ADR-0023): in the running server only; the tests call them directly.
  const stopMaintenance = env.isTest ? null : startMaintenance(ctx, { draftTtlDays: env.KYC_DRAFT_TTL_DAYS });
  const stopAuditVerifier = env.isTest ? null : startAuditVerifier(ctx);
  // The mail transport is checked once the server is up (never blocks boot); /readyz reports it until it works.
  app.addHook('onReady', async () => {
    void mailer.start?.();
  });
  app.addHook('onClose', async () => {
    await mailer.close?.();
    clearInterval(purge);
    clearInterval(sweep);
    if (mbwaySweep) clearInterval(mbwaySweep);
    if (pixSweep) clearInterval(pixSweep);
    if (pushSweep) clearInterval(pushSweep);
    if (reserveSweep) clearInterval(reserveSweep);
    if (dispatch) clearInterval(dispatch);
    stopMaintenance?.();
    stopAuditVerifier?.();
    if (campaignTimer) clearInterval(campaignTimer);
    if (acquirerPoll) clearInterval(acquirerPoll);
    if (!opts.db) await db.close();
  });
  return app;
}
