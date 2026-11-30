import type { FastifyInstance } from 'fastify';
import { AppError, Errors } from '../../lib/errors.js';
import { GatewayError } from '../gateway/types.js';
import { handleMbwayWebhook } from './mbway.js';
import { handlePixWebhook } from './pix.js';
import { verifyPixToken } from './pix-token.js';
import { handleGatewayEvent } from './service.js';

const MAX_BODY = 256 * 1024;

/**
 * Provider webhooks, mounted at /webhooks (outside /api: no cookies, no Origin/CSRF; authenticity = the provider's signature).
 * This plugin is ENCAPSULATED so its JSON parser, which keeps the raw bytes the signature is computed over, applies to nothing else.
 * Webhooks are the source of truth for payment results: the browser's return from checkout is never trusted.
 */
export async function webhookRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { env, gateways } = ctx;

  app.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: MAX_BODY }, (_req, body, done) => done(null, body));

  app.post(
    '/stripe/:mode',
    { bodyLimit: MAX_BODY, config: { rateLimit: { max: env.isTest ? 600_000 : 600, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const mode = (req.params as { mode?: unknown }).mode;
      if (mode !== 'test' && mode !== 'live') throw Errors.notFound();
      const gw = gateways.stripe(mode);
      if (!gw || !gw.webhookConfigured) throw new AppError('payments_unavailable', 'Webhook endpoint is not configured.', 503);

      let event;
      try {
        event = gw.verifyWebhook(
          Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
          req.headers['stripe-signature'] as string | undefined,
        );
      } catch (e) {
        // Never say why: a bad signature, a stale timestamp and a malformed body all look the same from outside.
        req.log.warn({ mode, detail: e instanceof GatewayError ? e.detail : undefined }, 'webhook rejected');
        throw new AppError('validation_error', 'Invalid webhook request.', 400);
      }
      const outcome = await handleGatewayEvent(ctx, 'stripe', mode, event);
      req.log.info({ mode, type: event.rawType, outcome }, 'webhook processed');
      return reply.send({ received: true });
    },
  );

  // MB WAY (ADR-0022): ONE endpoint (the partner has no test environment: test mode is the simulator, which sends no webhooks). Authenticity = the HMAC
  // signature over the raw body with the secret key saved in the console, plus a 5-minute window. The webhook only says WHICH transaction changed: the
  // result is booked from the partner's lookup, never from this body. Always a quick 2xx once the signature holds (the work is bounded, then continues).
  app.post(
    '/eaglepay',
    { bodyLimit: MAX_BODY, config: { rateLimit: { max: env.isTest ? 600_000 : 600, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const gw = gateways.mbwayPartner();
      if (!gw) throw new AppError('payments_unavailable', 'Webhook endpoint is not configured.', 503);
      let trigger;
      try {
        trigger = gw.verifyWebhook(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), {
          signature: req.headers['x-eagle-signature'] as string | undefined,
          timestamp: req.headers['x-eagle-timestamp'] as string | undefined,
        });
      } catch (e) {
        // Never say why: a bad signature, a stale timestamp and a malformed body all look the same from outside.
        req.log.warn({ detail: e instanceof GatewayError ? e.detail : undefined }, 'mbway webhook rejected');
        throw new AppError('validation_error', 'Invalid webhook request.', 400);
      }
      const work = handleMbwayWebhook(ctx, trigger)
        .then((outcome) => req.log.info({ outcome }, 'mbway webhook processed'))
        .catch((e: Error) => req.log.error({ err: e?.name }, 'mbway webhook processing failed: the sweeper will check it'));
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([work, new Promise<void>((resolve) => (timer = setTimeout(resolve, 3000)))]);
      clearTimeout(timer);
      return reply.send({ received: true });
    },
  );
  // Pix (ADR-0032): ONE address per charge, `/webhooks/pix/<charge id>.<token>`. The partner signs nothing, so authenticity = the token only this server can make
  // (it is part of the address we gave the partner). The call only says WHICH charge changed: the result is booked from the partner's lookup, never from this
  // body, so a replayed, forged or tampered call can change nothing. Test mode (the simulator) sends none. Always a quick 2xx once the token holds.
  app.post(
    '/pix/:token',
    { bodyLimit: MAX_BODY, config: { rateLimit: { max: env.isTest ? 600_000 : 600, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const chargeId = verifyPixToken(ctx, (req.params as { token?: unknown }).token);
      if (!chargeId) {
        // Never say why: an unknown address, a wrong token and a malformed one all look the same from outside.
        req.log.warn({}, 'pix webhook rejected');
        throw new AppError('validation_error', 'Invalid webhook request.', 400);
      }
      const work = handlePixWebhook(ctx, chargeId)
        .then((outcome) => req.log.info({ outcome }, 'pix webhook processed'))
        .catch((e: Error) => req.log.error({ err: e?.name }, 'pix webhook processing failed: the sweeper will check it'));
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([work, new Promise<void>((resolve) => (timer = setTimeout(resolve, 3000)))]);
      clearTimeout(timer);
      return reply.send({ received: true });
    },
  );
}
