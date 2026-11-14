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
import { ConsoleMailer, type Mailer } from './lib/mailer.js';
import { SmtpMailer } from './lib/smtp-mailer.js';
import { AppError, zodFields } from './lib/errors.js';
import { SessionService } from './lib/session.js';
import type { Ctx } from './lib/context.js';
import { authenticateRequest } from './plugins/guards.js';
import { healthRoutes } from './plugins/health.js';
import { registerBuildId } from './plugins/build-id.js';
import { registerSecurityHeaders } from './plugins/security-headers.js';
import { isMachinePath, registerWeb } from './plugins/web.js';
import { authRoutes } from './modules/auth/routes.js';
import { accountRoutes } from './modules/account/routes.js';
import { kycRoutes } from './modules/kyc/routes.js';
import { adminRoutes } from './modules/admin/routes.js';
import { StaffSessionService } from './modules/admin/session.js';
import { payoutAccountRoutes } from './modules/payout-accounts/routes.js';
import { paymentRoutes } from './modules/payments/routes.js';
import { kpiRoutes } from './modules/kpi/routes.js';
import { developerRoutes } from './modules/developers/routes.js';
import { devRoutes } from './modules/dev/routes.js';
import { GatewayRegistry } from './modules/gateway/registry.js';
import { checkoutRoutes } from './modules/checkout/routes.js';
import { v1Routes } from './modules/checkout/v1-routes.js';
import { webhookRoutes } from './modules/checkout/webhook-routes.js';
import { sweepExpired } from './modules/checkout/service.js';
import { maskKey } from './lib/redact.js';
import { buildLoggerOptions } from './lib/logger.js';
import { syncOpenPayouts } from './modules/payments/payouts.js';
import { WebhookDispatcher, type DispatcherOptions } from './modules/webhooks/dispatcher.js';
import { createWebhookSender, type WebhookSender } from './modules/webhooks/sender.js';
import { webhookRoutes as endpointWebhookRoutes } from './modules/webhooks/routes.js';

export interface BuildOptions {
  db?: Db;
  mailer?: Mailer;
  /** Tests inject gateways backed by a fake Stripe client. */
  gateways?: GatewayRegistry;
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
    // A well-formed id from the platform / a caller is kept (traceable end to end); anything else is replaced, so a log line cannot be forged.
    genReqId: (req) => {
      const given = req.headers['x-request-id'];
      return typeof given === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(given) ? given : randomBytes(8).toString('hex');
    },
  });

  // The server never changes the schema (its database role cannot): it checks that the database is at the schema this build expects.
  const db = opts.db ?? dbFromEnv(env);
  try {
    await assertSchemaCurrent(db);
  } catch (e) {
    if (!opts.db) await db.close();
    throw e;
  }
  const audit = new AuditService(db);
  const mailer: Mailer =
    opts.mailer ?? (env.smtp ? new SmtpMailer(env.smtp, { origin: env.origins[0]!, log: app.log }) : new ConsoleMailer(db, env, app.log));
  const gateways = opts.gateways ?? GatewayRegistry.fromEnv(env);
  const webhookSender = opts.webhooks?.sender ?? createWebhookSender(env);
  const ctx: Ctx = { env, db, audit, mailer, gateways, webhookSender, log: app.log };
  const webhooks = new WebhookDispatcher(ctx, opts.webhooks?.dispatcher);
  const sessions = new SessionService(db);
  const staffSessions = new StaffSessionService(db);
  app.decorate('ctx', ctx);
  app.decorate('sessions', sessions);
  app.decorate('webhooks', webhooks);
  app.decorateRequest('auth', null);
  app.decorateRequest('staff', null);
  app.decorateRequest('apiKey', null);
  if (!env.isTest) {
    const g = gateways.describe();
    app.log.info(
      {
        test: g.test,
        live: g.live ?? 'not configured',
        testKey: maskKey(env.stripe.test.secretKey),
        liveKey: maskKey(env.stripe.live.secretKey),
      },
      'payment gateways',
    );
  }

  // ── security headers (CSP, HSTS, framing, caching of API responses): plugins/security-headers.ts ──
  await registerSecurityHeaders(app, env);
  registerBuildId(app);

  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: env.isTest ? 100_000 : 300,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.ip,
    // Hashed build files are not an attack surface and one page load fetches dozens of them.
    allowList: (req) => req.url.startsWith('/assets/'),
    errorResponseBuilder: (_req, c) => {
      const body: ApiError = { error: { code: 'rate_limited', message: 'Too many requests. Please wait a moment and try again.' } };
      return Object.assign(new Error(body.error.message), { statusCode: c.statusCode, body });
    },
  });

  app.addHook('onRequest', (req, reply) => authenticateRequest(req, reply, ctx, sessions));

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
  app.get('/api/health', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async () => ({ status: 'ok' }));
  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(accountRoutes, { prefix: '/api/account' });
  await app.register(adminRoutes, { prefix: '/api/admin', sessions: staffSessions });
  await app.register(kycRoutes, { prefix: '/api/kyc' });
  await app.register(payoutAccountRoutes, { prefix: '/api/payout-accounts' });
  await app.register(paymentRoutes, { prefix: '/api' });
  await app.register(kpiRoutes, { prefix: '/api/kpi' });
  await app.register(developerRoutes, { prefix: '/api/developers' });
  await app.register(endpointWebhookRoutes, { prefix: '/api/developers', dispatcher: webhooks });
  await app.register(checkoutRoutes, { prefix: '/api' });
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
  if (env.isProd && env.adminAllowedIps.length === 0)
    app.log.warn(
      'ADMIN_ALLOWED_IPS is not set: the staff console answers from any address (password + authenticator code still protect it). Restrict it to your office / VPN addresses.',
    );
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
  // Webhook delivery: picks up due deliveries (claims are atomic, so overlapping ticks or several processes never double-send).
  const dispatchEvery = opts.webhooks?.intervalMs ?? (env.isTest ? 0 : 5_000);
  const dispatch =
    dispatchEvery > 0
      ? setInterval(() => webhooks.tick().catch((e) => app.log.warn({ e }, 'webhook dispatch failed')), dispatchEvery)
      : null;
  dispatch?.unref();
  // The mail transport is checked once the server is up (never blocks boot); /readyz reports it until it works.
  app.addHook('onReady', async () => {
    void mailer.start?.();
  });
  app.addHook('onClose', async () => {
    await mailer.close?.();
    clearInterval(purge);
    clearInterval(sweep);
    if (dispatch) clearInterval(dispatch);
    if (!opts.db) await db.close();
  });
  return app;
}
