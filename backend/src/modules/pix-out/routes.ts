import type { FastifyInstance } from 'fastify';
import { PixOutSwitchSchema, type PixOutState } from '@cashew/shared';
import { AppError, parse } from '../../lib/errors.js';
import { actorOf, requireAuth, requireNotBlocked, requireRecentAuth } from '../../plugins/guards.js';
import { assertIdentityVerified, assertTwoStepEnabled } from '../payments/payout-requirements.js';
import { verifyFreshCode } from '../payments/withdrawal-auth.js';
import { setMerchantSwitch } from './switches.js';
import { pixOutStateFor } from './terms.js';

/**
 * PIX OUT in Settings (ADR-0034). Registered with prefix `/api/pix-out`. Anyone who sees balances sees its state; SWITCHING it is the account OWNER's alone
 * (checked here, on top of the team policy): a team member, even one with full access, cannot switch money-out capabilities on.
 *
 * Switching it on or off is as hard as a withdrawal: the dashboard session (cookie + Origin + CSRF), the account not blocked, verified e-mail, identity
 * verified, two-factor authentication on, the recent password confirmation, and a FRESH single-use authenticator code. Staff must have allowed it first.
 */
export async function pixOutRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { db, env, audit } = ctx;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  app.addHook('preHandler', requireAuth);

  app.get('/', { config: lim(120, '1 minute') }, async (req): Promise<PixOutState> => pixOutStateFor(db, req.auth!.account.id));

  app.post(
    '/switch',
    { preHandler: requireNotBlocked, bodyLimit: 1024, config: lim(10, '1 hour') },
    async (req, reply): Promise<PixOutState> => {
      const a = req.auth!;
      try {
        if (a.user.team_role !== 'owner') throw new AppError('forbidden', 'Only the account owner can switch PIX OUT on or off.', 403);
        const body = parse(PixOutSwitchSchema, req.body);
        assertIdentityVerified(a);
        if (!a.user.email_verified_at) throw new AppError('email_not_verified', 'Verify your email address first.', 403);
        assertTwoStepEnabled(a);
        await requireRecentAuth.call(app, req, reply);
        const totp = await verifyFreshCode(ctx, a.user, a.account.id, body.totpCode);
        return await setMerchantSwitch(ctx, a.account.id, body.enabled, {
          userId: a.user.id,
          actor: actorOf(req),
          step: totp.step,
          ip: req.ip,
        });
      } catch (e) {
        if (e instanceof AppError) await audit.record('pix_out.switch_refused', actorOf(req), { requestId: req.id, code: e.code });
        throw e;
      }
    },
  );
}
