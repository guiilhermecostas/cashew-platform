import type { FastifyInstance } from 'fastify';
import { ListNotificationsQuerySchema } from '@cashew/shared';
import { parse, Errors } from '../../lib/errors.js';
import { requireAuth } from '../../plugins/guards.js';
import { listForAccount, markAllRead, markRead } from './service.js';

const NOTIFICATION_ID = /^ntf_[A-Za-z0-9_-]{16,40}$/;

/**
 * The merchant's bell (`/api/notifications`, ADR-0020). Session cookie + Origin + CSRF like every dashboard call; the account is ALWAYS the session's.
 * Reading is available to a blocked account too: it is how the notice of the block reaches it.
 */
export async function notificationRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });

  app.get('/', { preHandler: requireAuth, config: lim(120, '1 minute') }, async (req) =>
    listForAccount(ctx, req.auth!.account.id, parse(ListNotificationsQuerySchema, req.query)),
  );

  app.post('/read-all', { preHandler: requireAuth, bodyLimit: 1024, config: lim(30, '1 minute') }, async (req) => ({
    updated: await markAllRead(ctx, req.auth!.account.id),
  }));

  app.post('/:id/read', { preHandler: requireAuth, bodyLimit: 1024, config: lim(120, '1 minute') }, async (req) => {
    const id = (req.params as { id?: string }).id;
    if (typeof id !== 'string' || !NOTIFICATION_ID.test(id)) throw Errors.notFound('Notification not found.');
    await markRead(ctx, req.auth!.account.id, id);
    return { ok: true };
  });
}
