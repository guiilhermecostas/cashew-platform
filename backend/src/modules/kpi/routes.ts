import type { FastifyInstance } from 'fastify';
import { KpiQuerySchema, type KpiReport } from '@cashew/shared';
import { parse } from '../../lib/errors.js';
import { requireAuth } from '../../plugins/guards.js';
import { assertModeAllowed } from '../payments/payments.js';
import { registerReportRoutes } from './reports/routes.js';
import { buildKpiReport } from './service.js';

/**
 * Dashboard KPIs (internal, session-only: not part of the public /v1 API). Registered with prefix /api/kpi.
 * The account comes from the session, never from the request; live mode is refused until KYC is approved, exactly like the Home overview.
 */
export async function kpiRoutes(app: FastifyInstance) {
  const { ctx } = app;
  app.addHook('preHandler', requireAuth);

  app.get(
    '/',
    // Heavier than a plain list (several aggregations), so it gets its own, tighter limit.
    { config: { rateLimit: { max: ctx.env.isTest ? 60_000 : 60, timeWindow: '1 minute' } } },
    async (req, reply): Promise<KpiReport> => {
      const q = parse(KpiQuerySchema, req.query);
      assertModeAllowed(req.auth!.account.kyc_status, q.mode);
      reply.header('cache-control', 'no-store');
      return buildKpiReport(ctx, req.auth!.account.id, q);
    },
  );

  // The topic reports behind the sub-tabs of the KPI page (sales, payments, refunds, customers, payouts, fees, compare).
  registerReportRoutes(app);
}
