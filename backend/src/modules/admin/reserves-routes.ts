import type { FastifyInstance } from 'fastify';
import { AdminListReservesQuerySchema, AdminReserveLockSchema, AdminReserveReleaseSchema, ReserveTermsUpdateSchema } from '@cashew/shared';
import { parse } from '../../lib/errors.js';
import {
  adminReserveDetail,
  listAdminReserves,
  lockMerchantReserve,
  merchantReserve,
  releaseByStaff,
  setReserveTerms,
} from './reserves.js';
import { guard, staffActor, staffId } from './guards.js';
import { ACCOUNT_ID, idParam } from './query.js';

/**
 * The reserve desk (ADR-0030). Registered INSIDE the admin plugin, so the staff realm (IP allow-list, staff session, Origin, CSRF) already applies.
 * Reading needs `reserves:read`; everything that changes money or terms needs `reserves:manage`: the terms need the step-up, and releasing or locking
 * need a FRESH single-use authenticator code in the body (the strongest confirmation of the console). Every action is audited by its service.
 */
export async function reserveAdminRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const accountId = (req: { params: unknown }) =>
    idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Merchant not found.');

  app.get('/reserves', { preHandler: guard('reserves:read'), config: lim(240, '1 minute') }, async (req) =>
    listAdminReserves(ctx, parse(AdminListReservesQuerySchema, req.query)),
  );
  app.get('/reserves/:id', { preHandler: guard('reserves:read'), config: lim(240, '1 minute') }, async (req) =>
    adminReserveDetail(ctx, String((req.params as { id?: string }).id ?? '')),
  );
  app.get('/merchants/:accountId/reserve', { preHandler: guard('reserves:read'), config: lim(240, '1 minute') }, async (req) =>
    merchantReserve(ctx, accountId(req)),
  );

  app.put(
    '/merchants/:accountId/reserve',
    { preHandler: guard('reserves:manage', { stepUp: true }), bodyLimit: 2 * 1024, config: lim(60, '1 hour') },
    async (req) => setReserveTerms(ctx, staffId(req), staffActor(req), accountId(req), parse(ReserveTermsUpdateSchema, req.body)),
  );
  app.post('/reserves/release', { preHandler: guard('reserves:manage'), bodyLimit: 4 * 1024, config: lim(30, '1 hour') }, async (req) =>
    releaseByStaff(ctx, req.staff!, staffActor(req), parse(AdminReserveReleaseSchema, req.body)),
  );
  app.post(
    '/merchants/:accountId/reserve/lock',
    { preHandler: guard('reserves:manage'), bodyLimit: 4 * 1024, config: lim(10, '1 hour') },
    async (req) => lockMerchantReserve(ctx, req.staff!, staffActor(req), accountId(req), parse(AdminReserveLockSchema, req.body)),
  );
}
