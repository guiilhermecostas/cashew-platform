import type { FastifyInstance } from 'fastify';
import { ListPixChargesQuerySchema } from '@cashew/shared';
import { parse } from '../../lib/errors.js';
import { requireAuth } from '../../plugins/guards.js';
import { assertModeAllowed } from '../payments/payments.js';
import { listPixCharges } from './pix-list.js';

/** The dashboard's Pix list. Registered with prefix /api; the account always comes from the session. */
export async function pixChargeRoutes(app: FastifyInstance) {
  const { ctx } = app;
  app.get('/pix-charges', { preHandler: requireAuth }, async (req) => {
    const q = parse(ListPixChargesQuerySchema, req.query);
    assertModeAllowed(req.auth!.account.kyc_status, q.mode);
    return listPixCharges(ctx, req.auth!.account.id, q);
  });
}
