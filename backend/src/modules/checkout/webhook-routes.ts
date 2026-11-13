import type { FastifyInstance } from 'fastify';
import { AppError, Errors } from '../../lib/errors.js';
import { GatewayError } from '../gateway/types.js';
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
}
