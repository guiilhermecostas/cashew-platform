import type { FastifyInstance, FastifyRequest } from 'fastify';
import { PushSubscribeSchema, PushUnsubscribeSchema } from '@cashew/shared';
import { AppError, Errors, parse } from '../../lib/errors.js';
import { requireAuth } from '../../plugins/guards.js';
import type { PushOwner, PushService } from './service.js';

declare module 'fastify' {
  interface FastifyInstance {
    push: PushService;
  }
}

/** The routes both realms share: the same four calls, the owner being whoever the session says. */
export function pushHandlers(app: FastifyInstance, ownerOf: (req: FastifyRequest) => PushOwner, testUrl: string) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const off = () => new AppError('service_busy', 'Notifications are not available right now.', 503);
  return {
    getConfig: async () => app.push.config(),
    subscribe: async (req: FastifyRequest) => {
      if (!app.push.enabled) throw off();
      const body = parse(PushSubscribeSchema, req.body);
      const r = await app.push.subscribe(ownerOf(req), body);
      if (r === 'unsupported_endpoint')
        throw Errors.validation('This browser’s notification service is not supported.', { endpoint: 'Not supported' });
      return { ok: true };
    },
    unsubscribe: async (req: FastifyRequest) => {
      const body = parse(PushUnsubscribeSchema, req.body);
      await app.push.unsubscribe(ownerOf(req), body.endpoint);
      return { ok: true };
    },
    test: async (req: FastifyRequest) => {
      if (!app.push.enabled) throw off();
      return { sent: await app.push.sendTest(ownerOf(req), testUrl) };
    },
    lim,
  };
}

/**
 * Sale notifications for a dashboard user (`/api/push`, ADR-0045). Session cookie + Origin + CSRF like every dashboard call, and the team-access table
 * decides who may turn it on (`payments:read`: the notification carries the amount of a sale). The owner of a device is ALWAYS the session's user.
 */
export async function pushRoutes(app: FastifyInstance) {
  const h = pushHandlers(app, (req) => ({ realm: 'merchant', userId: req.auth!.user.id, accountId: req.auth!.account.id }), '/payments');
  app.get('/config', { preHandler: requireAuth, config: h.lim(60, '1 minute') }, h.getConfig);
  app.put('/subscription', { preHandler: requireAuth, bodyLimit: 4096, config: h.lim(30, '1 minute') }, h.subscribe);
  app.post('/unsubscribe', { preHandler: requireAuth, bodyLimit: 4096, config: h.lim(30, '1 minute') }, h.unsubscribe);
  app.post('/test', { preHandler: requireAuth, bodyLimit: 1024, config: h.lim(6, '1 minute') }, h.test);
}
