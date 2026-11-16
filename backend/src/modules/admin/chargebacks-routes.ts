import type { FastifyInstance } from 'fastify';
import {
  AdminChargebackDecisionSchema,
  AdminChargebackNoteSchema,
  AdminChargebackRegisterSchema,
  AdminListChargebacksQuerySchema,
} from '@cashew/shared';
import { parse } from '../../lib/errors.js';
import { addStaffNote, decideChargeback } from '../chargebacks/service.js';
import { adminChargebackDetail, listAdminChargebacks, registerChargeback } from './chargebacks.js';
import { guard, staffActor, staffId } from './guards.js';

/**
 * The chargeback desk (ADR-0029). Registered INSIDE the admin plugin, so the staff realm (IP allow-list, staff session, Origin, CSRF) already applies.
 * Reading needs `chargebacks:read`; every action needs `chargebacks:manage` AND the step-up (a recent authenticator code) because deciding one moves
 * money. Every action is audited by the service that performs it, with the staff id and never the merchant's answer.
 */
export async function chargebackAdminRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const idOf = (req: { params: unknown }) => String((req.params as { id?: string }).id ?? '');

  app.get('/chargebacks', { preHandler: guard('chargebacks:read'), config: lim(240, '1 minute') }, async (req) =>
    listAdminChargebacks(ctx, parse(AdminListChargebacksQuerySchema, req.query)),
  );
  app.get('/chargebacks/:id', { preHandler: guard('chargebacks:read'), config: lim(240, '1 minute') }, async (req) =>
    adminChargebackDetail(ctx, idOf(req)),
  );

  const act = { preHandler: guard('chargebacks:manage', { stepUp: true }), config: lim(60, '1 hour') };
  app.post('/chargebacks', { ...act, bodyLimit: 8 * 1024 }, async (req, reply) => {
    const id = await registerChargeback(ctx, staffId(req), staffActor(req), parse(AdminChargebackRegisterSchema, req.body));
    return reply.status(201).send(await adminChargebackDetail(ctx, id));
  });
  app.post('/chargebacks/:id/decision', { ...act, bodyLimit: 8 * 1024 }, async (req) => {
    const id = idOf(req);
    await decideChargeback(ctx, { id: staffId(req) }, staffActor(req), id, parse(AdminChargebackDecisionSchema, req.body));
    return adminChargebackDetail(ctx, id);
  });
  app.post('/chargebacks/:id/notes', { ...act, bodyLimit: 8 * 1024 }, async (req, reply) => {
    const id = idOf(req);
    await addStaffNote(ctx, { id: staffId(req) }, staffActor(req), id, parse(AdminChargebackNoteSchema, req.body).text);
    return reply.status(201).send(await adminChargebackDetail(ctx, id));
  });
}
