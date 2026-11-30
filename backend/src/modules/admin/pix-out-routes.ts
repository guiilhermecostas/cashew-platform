import type { FastifyInstance } from 'fastify';
import { AdminPixOutSwitchSchema, AdminPixSettingsSchema, AdminPixTermsUpdateSchema } from '@cashew/shared';
import { parse } from '../../lib/errors.js';
import { adminPixOutMerchant, loadPixSettings, setMerchantPixTerms, updatePixSettings } from '../pix-out/terms.js';
import { setStaffSwitch } from '../pix-out/switches.js';
import { guard, staffActor, staffId } from './guards.js';
import { ACCOUNT_ID, idParam } from './query.js';
import { clearStaffCodeFailures, requireStaffCode } from './second-factor.js';

/**
 * PIX OUT and the Pix rail's terms, as staff see them (ADR-0034). Registered INSIDE the admin plugin, so the staff realm (IP allow-list, staff session,
 * Origin, CSRF) already applies. Reading needs `payouts:read`; EVERY change needs `pix_out:manage` (administrators only) and:
 *  - switching PIX OUT on or off: a fresh single-use authenticator code IN THE REQUEST (checked, counted against the lockout, spent only if something changes);
 *  - the terms: the step-up of the session, audited with before and after.
 */
export async function pixOutAdminRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const accountOf = (req: { params: unknown }) =>
    idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Merchant not found.');
  const mover = (req: Parameters<typeof staffId>[0]) => ({ staffId: staffId(req), actor: staffActor(req) });

  app.get('/merchants/:accountId/pix-out', { preHandler: guard('payouts:read') }, async (req) =>
    adminPixOutMerchant(ctx.db, accountOf(req)),
  );

  app.post(
    '/merchants/:accountId/pix-out/switch',
    { preHandler: guard('pix_out:manage'), config: lim(10, '1 hour'), bodyLimit: 1024 },
    async (req) => {
      const accountId = accountOf(req);
      const body = parse(AdminPixOutSwitchSchema, req.body);
      const staff = req.staff!.staff;
      const step = await requireStaffCode(ctx, staff, body.totpCode, async () => {
        await ctx.audit.record('admin.pix_out.code_failed', { ...staffActor(req), accountId }, { staffId: staff.id });
      });
      await clearStaffCodeFailures(ctx, staff);
      await setStaffSwitch(ctx, accountId, body.enabled, { ...mover(req), step });
      return adminPixOutMerchant(ctx.db, accountId);
    },
  );

  app.put(
    '/merchants/:accountId/pix-terms',
    { preHandler: guard('pix_out:manage', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) => setMerchantPixTerms(ctx, accountOf(req), parse(AdminPixTermsUpdateSchema, req.body), mover(req)),
  );

  app.get('/pix-settings', { preHandler: guard('payouts:read') }, async () => loadPixSettings(ctx.db));
  app.put('/pix-settings', { preHandler: guard('pix_out:manage', { stepUp: true }), config: lim(20, '1 minute') }, async (req) =>
    updatePixSettings(ctx, parse(AdminPixSettingsSchema, req.body), mover(req)),
  );
}
