import type { FastifyInstance } from 'fastify';
import {
  AdminListWithdrawalsQuerySchema,
  AdminMerchantPayoutTermsUpdateSchema,
  AdminPixPaidSchema,
  AdminPayoutSettingsUpdateSchema,
  AdminWithdrawalFailedSchema,
  AdminWithdrawalPaidSchema,
  type AdminPayoutSettingsDto,
} from '@cashew/shared';
import { Errors, parse } from '../../lib/errors.js';
import { approvePayout, completePayout, failPayout, revealWithdrawalAddress, startPayout } from '../payments/payouts.js';
import { loadPayoutSettings, merchantPayoutTerms, setMerchantPayoutTerms, updatePayoutSettings } from '../payments/payout-settings.js';
import { guard, staffActor, staffId } from './guards.js';
import { ACCOUNT_ID, idParam } from './query.js';
import { getWithdrawal, listWithdrawals } from './withdrawals.js';

/** Withdrawal ids are `po_` + 22 base64url characters. Anything else is refused before it reaches the database. */
const PAYOUT_ID = /^po_[A-Za-z0-9_-]{16,40}$/;

/**
 * The withdrawal desk and the withdrawal terms (ADR-0017). Registered INSIDE the admin plugin, so the staff realm (IP allow-list, staff session,
 * Origin, CSRF) already applies. Reading needs `payouts:read`; moving a withdrawal needs `payouts:process` AND a fresh authenticator code, as does
 * every change of the terms (`payout_settings:manage`). Every action is audited by the service that performs it.
 */
export async function withdrawalRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const payoutId = (req: { params: unknown }) => idParam((req.params as { id?: string }).id, PAYOUT_ID, 'Withdrawal not found.');
  const mover = (req: Parameters<typeof staffId>[0]) => ({ staffId: staffId(req), actor: staffActor(req) });

  // ── the desk ────────────────────────────────────────────────────────────
  app.get('/withdrawals', { preHandler: guard('payouts:read') }, async (req) =>
    listWithdrawals(ctx, parse(AdminListWithdrawalsQuerySchema, req.query)),
  );
  app.get('/withdrawals/:id', { preHandler: guard('payouts:read') }, async (req) => getWithdrawal(ctx, payoutId(req)));

  const act = { preHandler: guard('payouts:process', { stepUp: true }), config: lim(60, '1 minute') };
  app.post('/withdrawals/:id/start', act, async (req) => {
    const id = payoutId(req);
    await startPayout(ctx, id, mover(req));
    return getWithdrawal(ctx, id);
  });
  app.post('/withdrawals/:id/paid', act, async (req) => {
    const id = payoutId(req);
    // The proof of payment depends on the rail: a transaction hash (USDT) or the bank's end-to-end id (Pix).
    const row = await ctx.db.one<{ rail: 'usdt' | 'pix' }>("SELECT rail FROM payouts WHERE id = ? AND mode = 'live'", id);
    if (!row) throw Errors.notFound('Withdrawal not found.');
    const proof = row.rail === 'pix' ? parse(AdminPixPaidSchema, req.body).endToEndId : parse(AdminWithdrawalPaidSchema, req.body).txHash;
    await completePayout(ctx, id, proof, mover(req));
    return getWithdrawal(ctx, id);
  });
  /** A large Pix withdrawal is held until an ADMINISTRATOR approves it (a different permission from sending it: two people, two decisions). */
  app.post(
    '/withdrawals/:id/approve',
    { preHandler: guard('pix_out:manage', { stepUp: true }), config: lim(60, '1 minute') },
    async (req) => {
      const id = payoutId(req);
      await approvePayout(ctx, id, mover(req));
      return getWithdrawal(ctx, id);
    },
  );
  app.post('/withdrawals/:id/failed', act, async (req) => {
    const id = payoutId(req);
    const { reason } = parse(AdminWithdrawalFailedSchema, req.body);
    await failPayout(ctx, id, reason, mover(req));
    return getWithdrawal(ctx, id);
  });
  /** POST (not GET): revealing the address is an action with a record, never something a link or a prefetch may trigger. */
  app.post(
    '/withdrawals/:id/address',
    { preHandler: guard('payouts:process', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) => revealWithdrawalAddress(ctx, payoutId(req), mover(req)),
  );

  // ── the terms ───────────────────────────────────────────────────────────
  app.get('/payout-settings', { preHandler: guard('payouts:read') }, async (): Promise<AdminPayoutSettingsDto> =>
    loadPayoutSettings(ctx.db),
  );
  app.put('/payout-settings', { preHandler: guard('payout_settings:manage', { stepUp: true }), config: lim(20, '1 minute') }, async (req) =>
    updatePayoutSettings(ctx, parse(AdminPayoutSettingsUpdateSchema, req.body), mover(req)),
  );
  const accountOf = (req: { params: unknown }) =>
    idParam((req.params as { accountId?: string }).accountId, ACCOUNT_ID, 'Merchant not found.');
  app.get('/merchants/:accountId/payout-terms', { preHandler: guard('payouts:read') }, async (req) =>
    merchantPayoutTerms(ctx.db, accountOf(req)),
  );
  app.put(
    '/merchants/:accountId/payout-terms',
    { preHandler: guard('payout_settings:manage', { stepUp: true }), config: lim(30, '1 minute') },
    async (req) => setMerchantPayoutTerms(ctx, accountOf(req), parse(AdminMerchantPayoutTermsUpdateSchema, req.body), mover(req)),
  );
}
