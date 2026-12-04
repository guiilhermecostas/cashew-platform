import type { FastifyInstance } from 'fastify';
import { pushHandlers } from '../push/routes.js';
import { guard, staffId } from './guards.js';

/**
 * Sale notifications for a staff member (ADR-0045): the sales of EVERY seller. Registered inside the admin plugin, so the staff realm applies (IP
 * allow-list, staff session, Origin, CSRF); turning it on needs `payments:read`, which is also re-checked for every notification that is sent.
 */
export async function pushAdminRoutes(app: FastifyInstance) {
  const h = pushHandlers(app, (req) => ({ realm: 'staff', staffId: staffId(req) }), '/admin/payments');
  const read = guard('payments:read');
  app.get('/push/config', { preHandler: read, config: h.lim(60, '1 minute') }, h.getConfig);
  app.put('/push/subscription', { preHandler: read, bodyLimit: 4096, config: h.lim(30, '1 minute') }, h.subscribe);
  app.post('/push/unsubscribe', { preHandler: read, bodyLimit: 4096, config: h.lim(30, '1 minute') }, h.unsubscribe);
  app.post('/push/test', { preHandler: read, bodyLimit: 1024, config: h.lim(6, '1 minute') }, h.test);
}
