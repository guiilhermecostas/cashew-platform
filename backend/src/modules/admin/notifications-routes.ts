import type { FastifyInstance } from 'fastify';
import {
  AdminListNotificationsQuerySchema,
  AudienceCountRequestSchema,
  NotificationComposeSchema,
  NotificationSendSchema,
} from '@cashew/shared';
import { parse } from '../../lib/errors.js';
import { guard, staffActor, staffId } from './guards.js';
import {
  audienceCount,
  createNotification,
  deleteNotification,
  listNotifications,
  sendNotification,
  updateNotification,
} from './notifications.js';
import { idParam, NOTIF_ID } from './query.js';

/** In-app notifications from the staff console (`/api/admin/notifications`, ADR-0020). `notifications:manage` (admin); sending also needs the step-up. */
export async function notificationAdminRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const id = (req: { params: unknown }) => idParam((req.params as { id?: string }).id, NOTIF_ID, 'Notification not found.');

  app.get('/', { preHandler: guard('notifications:manage') }, async (req) =>
    listNotifications(ctx, parse(AdminListNotificationsQuerySchema, req.query)),
  );
  app.post('/audience-count', { preHandler: guard('notifications:manage'), config: lim(120, '1 minute') }, async (req) => ({
    count: await audienceCount(ctx, parse(AudienceCountRequestSchema, req.body).audience),
  }));
  app.post('/', { preHandler: guard('notifications:manage'), config: lim(60, '1 hour') }, async (req, reply) =>
    reply.status(201).send(await createNotification(ctx, staffId(req), parse(NotificationComposeSchema, req.body))),
  );
  app.put('/:id', { preHandler: guard('notifications:manage'), config: lim(120, '1 hour') }, async (req) =>
    updateNotification(ctx, staffId(req), id(req), parse(NotificationComposeSchema, req.body)),
  );
  app.delete('/:id', { preHandler: guard('notifications:manage', { stepUp: true }), config: lim(60, '1 hour') }, async (req, reply) => {
    await deleteNotification(ctx, staffId(req), id(req));
    return reply.status(204).send();
  });
  app.post('/:id/send', { preHandler: guard('notifications:manage', { stepUp: true }), config: lim(30, '1 hour') }, async (req) =>
    sendNotification(ctx, staffId(req), id(req), parse(NotificationSendSchema, req.body).confirmCount, staffActor(req)),
  );
}
