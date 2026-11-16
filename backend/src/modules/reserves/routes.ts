import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../../plugins/guards.js';
import { retainedSummary } from './service.js';

/**
 * What a merchant may know about the rolling reserve (ADR-0030): ONLY the total held, per currency. Which sales, when, and on what terms stay with
 * staff. Team access: the balances permission, like the balances themselves.
 */
export async function reserveRoutes(app: FastifyInstance) {
  const { ctx } = app;
  app.get(
    '/api/reserves/summary',
    { preHandler: requireAuth, config: { rateLimit: { max: ctx.env.isTest ? 240_000 : 240, timeWindow: '1 minute' } } },
    async (req) => ({
      data: await retainedSummary(ctx, req.auth!.account.id),
    }),
  );
}
