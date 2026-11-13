import type { FastifyInstance } from 'fastify';
import {
  BalancesQuerySchema,
  CreatePayoutRequestSchema,
  CreateTestPaymentRequestSchema,
  ListPayoutsQuerySchema,
  ListPaymentsQuerySchema,
  OverviewQuerySchema,
  PayoutReadinessQuerySchema,
  RefundRequestSchema,
  type BalancesResponseSchema,
} from '@cashew/shared';
import type { z } from 'zod';
import { Errors, parse } from '../../lib/errors.js';
import { actorOf, requireAuth, requireRecentAuth } from '../../plugins/guards.js';
import { loadSession, refundSession } from '../checkout/service.js';
import { SETTLEMENT_DAYS, balancesFor } from './ledger.js';
import { buildOverview } from './overview.js';
import { assertIdentityVerified, assertTwoStepEnabled, payoutReadiness, requirePayoutBank } from './payout-requirements.js';
import { assertModeAllowed, createTestPayment, getPayment, listPayments, refundPayment } from './payments.js';
import { TEST_DESTINATION, createPayout, listPayouts } from './payouts.js';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Payments, balances and payouts. Registered with prefix /api, so full paths are declared here. */
export async function paymentRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { db, env, audit } = ctx;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  app.addHook('preHandler', requireAuth);

  /** A malformed id can never belong to anybody, so it is reported exactly like an unknown one. */
  const idParam = (req: { params: unknown }): string => {
    const id = (req.params as { id?: unknown }).id;
    if (typeof id !== 'string' || !ID_RE.test(id)) throw Errors.notFound();
    return id;
  };

  // ── payments ────────────────────────────────────────────────────────────
  app.get('/payments', async (req) => {
    const q = parse(ListPaymentsQuerySchema, req.query);
    assertModeAllowed(req.auth!.account.kyc_status, q.mode);
    return listPayments(ctx, req.auth!.account.id, q);
  });

  app.get('/payments/:id', async (req) => {
    const p = await getPayment(ctx, req.auth!.account.id, idParam(req));
    assertModeAllowed(req.auth!.account.kyc_status, p.mode);
    return p;
  });

  app.post('/payments/test', { config: lim(60, '1 minute') }, async (req, reply) => {
    const body = parse(CreateTestPaymentRequestSchema, req.body);
    const p = await createTestPayment(ctx, req.auth!.account.id, body);
    await audit.record('payment.test_created', actorOf(req), { paymentId: p.id, status: p.status });
    return reply.status(201).send(p);
  });

  app.post('/payments/:id/refund', { config: lim(60, '1 minute') }, async (req, reply) => {
    const accountId = req.auth!.account.id;
    const id = idParam(req);
    const session = (await loadSession(ctx, id, { accountId, mode: 'test' })) ?? (await loadSession(ctx, id, { accountId, mode: 'live' }));
    if (!session) {
      // Simulated payment (no gateway): full refund of a test payment, as before.
      const p = await refundPayment(ctx, accountId, id);
      await audit.record('payment.refunded', actorOf(req), { paymentId: p.id });
      return p;
    }
    // Card payment made through a gateway: refunded at the provider too (full, or partial with { amount }). Live needs a recent password confirmation.
    const body = parse(RefundRequestSchema, req.body);
    assertModeAllowed(req.auth!.account.kyc_status, session.mode);
    if (session.mode === 'live') await requireRecentAuth.call(app, req, reply);
    await refundSession(ctx, { accountId, mode: session.mode, paymentId: id, amount: body.amount, via: 'dashboard' });
    return getPayment(ctx, accountId, id);
  });

  // ── overview & balances ─────────────────────────────────────────────────
  app.get('/overview', async (req) => {
    const q = parse(OverviewQuerySchema, req.query);
    assertModeAllowed(req.auth!.account.kyc_status, q.mode);
    return buildOverview(ctx, req.auth!.account.id, q.mode, q.days);
  });

  app.get('/balances', async (req): Promise<z.infer<typeof BalancesResponseSchema>> => {
    const q = parse(BalancesQuerySchema, req.query);
    assertModeAllowed(req.auth!.account.kyc_status, q.mode);
    return { mode: q.mode, balances: await balancesFor(db, req.auth!.account.id, q.mode), settlementDays: SETTLEMENT_DAYS };
  });

  // ── payouts ─────────────────────────────────────────────────────────────
  app.get('/payouts', async (req) => {
    const q = parse(ListPayoutsQuerySchema, req.query);
    assertModeAllowed(req.auth!.account.kyc_status, q.mode);
    return listPayouts(ctx, req.auth!.account.id, q);
  });

  /** Advisory: lets the dashboard show what a payout still needs BEFORE the user types. POST /payouts re-checks everything itself. */
  app.get('/payouts/readiness', { config: lim(120, '1 minute') }, async (req) => {
    const q = parse(PayoutReadinessQuerySchema, req.query);
    return payoutReadiness(db, req.auth!, q.mode, q.currency);
  });

  app.post('/payouts', { config: lim(10, '1 minute') }, async (req, reply) => {
    const body = parse(CreatePayoutRequestSchema, req.body);
    const a = req.auth!;
    let destination = TEST_DESTINATION;
    let bankAccountId: string | null = null;

    if (body.mode === 'live') {
      // Real money leaves the platform: every gate must pass BEFORE the ledger is touched.
      assertIdentityVerified(a);
      assertTwoStepEnabled(a);
      await requireRecentAuth.call(app, req, reply);
      const bank = await requirePayoutBank(db, a.account.id, body.currency);
      destination = bank.label;
      bankAccountId = bank.id;
    }

    const payout = await createPayout(ctx, {
      accountId: a.account.id,
      mode: body.mode,
      currency: body.currency,
      amount: body.amount,
      destination,
      bankAccountId,
    });
    await audit.record('payout.created', actorOf(req), {
      payoutId: payout.id,
      mode: payout.mode,
      currency: payout.currency,
      amount: payout.amount,
    });
    return reply.status(201).send(payout);
  });
}
