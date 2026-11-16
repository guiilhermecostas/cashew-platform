import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ListChargebacksQuerySchema,
  RespondChargebackRequestSchema,
  SimulateChargebackRequestSchema,
  type ChargebackSummaryDto,
  ModeSchema,
} from '@cashew/shared';
import { z } from 'zod';
import { Errors, parse } from '../../lib/errors.js';
import { requireAuth } from '../../plugins/guards.js';
import { chargebackSummary, getChargeback, listChargebacks, respondToChargeback, simulateChargeback } from './service.js';

const SummaryQuery = z.object({ mode: ModeSchema.default('test') }).strict();
const PAYMENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The merchant's chargebacks (ADR-0029). Session-authenticated like every `/api` route, scoped by the signed-in account (another account's id is a 404),
 * and gated by the team permissions in plugins/team-access.ts: `chargebacks:read` to look, `chargebacks:respond` to answer. Answering is NOT blocked
 * by an account block: a blocked merchant must still be able to answer a chargeback.
 */
export async function chargebackRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const idOf = (req: { params: unknown }) => String((req.params as { id?: string }).id ?? '');
  const actor = (req: FastifyRequest) => ({
    ip: req.ip,
    userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
  });

  app.get('/api/chargebacks', { preHandler: requireAuth, config: lim(240, '1 minute') }, async (req) =>
    listChargebacks(ctx, req.auth!.account.id, parse(ListChargebacksQuerySchema, req.query)),
  );
  app.get(
    '/api/chargebacks/summary',
    { preHandler: requireAuth, config: lim(240, '1 minute') },
    async (req): Promise<ChargebackSummaryDto> => chargebackSummary(ctx, req.auth!.account.id, parse(SummaryQuery, req.query).mode),
  );
  app.get('/api/chargebacks/:id', { preHandler: requireAuth, config: lim(240, '1 minute') }, async (req) =>
    getChargeback(ctx, req.auth!.account.id, idOf(req)),
  );
  app.post('/api/chargebacks/:id/respond', { preHandler: requireAuth, bodyLimit: 16 * 1024, config: lim(60, '1 hour') }, async (req) =>
    respondToChargeback(ctx, req.auth!, actor(req), idOf(req), parse(RespondChargebackRequestSchema, req.body)),
  );
  // Test mode only: try the whole life of a chargeback on a test payment.
  app.post(
    '/api/payments/:id/simulate-chargeback',
    { preHandler: requireAuth, bodyLimit: 4 * 1024, config: lim(30, '1 hour') },
    async (req, reply) => {
      const paymentId = idOf(req);
      if (!PAYMENT_ID.test(paymentId)) throw Errors.notFound('Payment not found.');
      const body = parse(SimulateChargebackRequestSchema, req.body ?? {});
      return reply.status(201).send(await simulateChargeback(ctx, req.auth!, actor(req), paymentId, body));
    },
  );
}
