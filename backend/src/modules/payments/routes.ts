import type { FastifyInstance } from 'fastify';
import {
  BalancesQuerySchema,
  CancelPayoutRequestSchema,
  CreatePayoutRequestSchema,
  IDEMPOTENCY_KEY_PATTERN,
  CreateTestPaymentRequestSchema,
  ListPayoutsQuerySchema,
  ListPaymentsQuerySchema,
  OverviewQuerySchema,
  PayoutReadinessQuerySchema,
  RefundRequestSchema,
  type BalancesResponseSchema,
  type WithdrawalTerms,
} from '@cashew/shared';
import type { z } from 'zod';
import { AppError, Errors, parse } from '../../lib/errors.js';
import { actorOf, requireAuth, requireNoFaceHold, requireNotBlocked, requireRecentAuth } from '../../plugins/guards.js';
import { loadSession, refundSession } from '../checkout/service.js';
import { SETTLEMENT_DAYS, balancesFor } from './ledger.js';
import { buildOverview } from './overview.js';
import { assertIdentityVerified, assertTwoStepEnabled, payoutReadiness } from './payout-requirements.js';
import { withdrawalTermsFor } from './payout-settings.js';
import { assertModeAllowed, createTestPayment, getPayment, listPayments, refundPayment } from './payments.js';
import { cancelPayout, createPayout, findIdempotent, listPayouts, requestHashOf, toPayoutDto } from './payouts.js';
import { createPixPayout, findPixIdempotent, pixRequestHash } from '../pix-out/create.js';
import { pixTermsFor, publicTerms } from '../pix-out/terms.js';
import { verifyFreshCode } from './withdrawal-auth.js';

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

  app.post('/payments/test', { preHandler: requireNotBlocked, config: lim(60, '1 minute') }, async (req, reply) => {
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

  /** Advisory: lets the dashboard show what a withdrawal still needs BEFORE the user types. POST /payouts re-checks everything itself. */
  app.get('/payouts/readiness', { config: lim(120, '1 minute') }, async (req) => {
    const q = parse(PayoutReadinessQuerySchema, req.query);
    return payoutReadiness(db, req.auth!, q.mode);
  });

  /** What a withdrawal costs THIS merchant right now (its own fee or the platform's, the minimum, the EUR→USD or BRL→USD rate). The preview is computed from it with the shared `quoteWithdrawal`. */
  app.get('/payouts/terms', { config: lim(120, '1 minute') }, async (req): Promise<WithdrawalTerms> =>
    withdrawalTermsFor(db, req.auth!.account.id),
  );

  /** What a Pix withdrawal costs and allows THIS merchant right now (ADR-0034): the preview is computed from it with the shared `quotePixPayout`. */
  app.get('/payouts/pix-terms', { config: lim(120, '1 minute') }, async (req) => publicTerms(await pixTermsFor(db, req.auth!.account.id)));

  /**
   * THE most hardened route of the system (ADR-0017): it moves money out of the platform. In this order, nothing before the first line costs the caller
   * a code: a dashboard session (cookie) + Origin + CSRF token (the global hook; there is no origin-only exemption here) → not blocked → a required
   * `Idempotency-Key` → a strict body → (a retry of a request that already succeeded returns that withdrawal and stops here) → for LIVE: verified
   * e-mail, verified identity, two-factor authentication on, a recent password confirmation, then a FRESH single-use authenticator code → the
   * transaction (account lock, terms, pauses, limits, wallet lock, balance, claim of the code, debit + payout row + snapshot). Public API keys never
   * reach it: they are accepted on `/v1` only. Every refusal answers a stable error code and is audited with the request id.
   */
  // Money leaving: not for a blocked account (ADR-0016), nor one that owes a face verification (ADR-0036).
  const moneyOut = [requireNotBlocked, requireNoFaceHold];
  app.post('/payouts', { preHandler: moneyOut, bodyLimit: 4 * 1024, config: lim(5, '1 hour') }, async (req, reply) => {
    const a = req.auth!;
    const raw = req.body as { mode?: unknown; currency?: unknown; amount?: unknown } | null;
    const refuse = async (e: unknown): Promise<never> => {
      if (e instanceof AppError)
        await audit.record('payout.refused', actorOf(req), {
          requestId: req.id,
          code: e.code,
          mode: raw?.mode === 'live' ? 'live' : raw?.mode === 'test' ? 'test' : null,
        });
      throw e;
    };
    try {
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !IDEMPOTENCY_KEY_PATTERN.test(key))
        throw Errors.validation(
          'Send an Idempotency-Key header: 16 to 64 characters (letters, digits, - and _), new for every withdrawal.',
          {
            'Idempotency-Key': 'Required: 16-64 characters',
          },
        );
      const body = parse(CreatePayoutRequestSchema, req.body);
      // The rail: a Pix key (or `rail: 'pix'`) is the Pix rail (ADR-0034), anything else is USDT. The account id is part of the query: another merchant's key is "not found".
      const chosen = body.payoutAccountId
        ? await db.one<{ kind: 'wallet' | 'pix' }>(
            'SELECT kind FROM bank_accounts WHERE id = ? AND account_id = ? AND deleted_at IS NULL',
            body.payoutAccountId,
            a.account.id,
          )
        : null;
      const pix = body.rail === 'pix' || chosen?.kind === 'pix';
      const hash = pix
        ? pixRequestHash(env, { mode: body.mode, net: body.amount, destination: `account:${body.payoutAccountId ?? ''}` })
        : requestHashOf({ mode: body.mode, currency: body.currency, amount: body.amount, walletId: body.payoutAccountId });

      // a double click, a retry after a timeout: the first withdrawal, never a second one
      const prior = pix
        ? await findPixIdempotent(ctx, a.account.id, key, hash).then((r) => (r ? toPayoutDto(r) : null))
        : await findIdempotent(ctx, a.account.id, key, hash);
      if (prior) return reply.status(200).header('idempotent-replayed', 'true').send(prior);

      let totp: Awaited<ReturnType<typeof verifyFreshCode>> | undefined;
      if (body.mode === 'live') {
        // Real money leaves the platform: every gate must pass BEFORE the ledger is touched (the wallet itself is checked inside the transaction).
        assertIdentityVerified(a);
        if (!a.user.email_verified_at) throw new AppError('email_not_verified', 'Verify your email address to withdraw.', 403);
        assertTwoStepEnabled(a);
        await requireRecentAuth.call(app, req, reply);
        totp = await verifyFreshCode(ctx, a.user, a.account.id, body.totpCode);
      }

      // Said only now, after every gate: before the authenticator code is right, nothing about the account ids of this merchant can be learned.
      if (pix && body.currency !== 'BRL')
        throw Errors.validation('Pix withdrawals are in BRL.', { currency: 'Pix withdrawals are in BRL' });
      if (pix && body.rail === 'usdt') throw Errors.validation('This payout account is a Pix key.', { rail: 'Choose a wallet' });

      const { payout, replayed } = pix
        ? await createPixPayout(ctx, {
            accountId: a.account.id,
            mode: body.mode,
            net: body.amount,
            destination: { via: 'account', payoutAccountId: body.payoutAccountId ?? null },
            source: 'dashboard',
            idempotencyKey: key,
            requestHash: hash,
            ip: req.ip,
            ...(body.expectedTotal !== undefined ? { expectedTotal: body.expectedTotal } : {}),
            ...(totp ? { totp } : {}),
          })
        : await createPayout(ctx, {
            accountId: a.account.id,
            mode: body.mode,
            currency: body.currency,
            amount: body.amount,
            walletId: body.payoutAccountId ?? null,
            idempotencyKey: key,
            requestHash: hash,
            ip: req.ip,
            ...(body.expectedUsdtAmount !== undefined ? { expectedUsdtAmount: body.expectedUsdtAmount } : {}),
            ...(totp ? { totp } : {}),
          });
      if (replayed) return reply.status(200).header('idempotent-replayed', 'true').send(payout); // lost a race to an identical request
      await audit.record('payout.created', actorOf(req), {
        requestId: req.id,
        payoutId: payout.id,
        mode: payout.mode,
        currency: payout.currency,
        amount: payout.amount,
        fee: payout.fee,
        usdtAmount: payout.usdtAmount,
        network: payout.network,
        ...(pix ? { rail: 'pix', netAmount: payout.netAmount } : {}),
      });
      return reply.status(201).send(payout);
    } catch (e) {
      return refuse(e);
    }
  });

  /**
   * The merchant changes their mind while nobody has started the withdrawal: everything goes back to the balance. The same stack as creating one (a LIVE
   * withdrawal also needs the recent password confirmation and a fresh authenticator code), and the withdrawal is looked up WITH the session's account id:
   * another merchant's withdrawal is exactly "not found".
   */
  app.post('/payouts/:id/cancel', { preHandler: requireNotBlocked, bodyLimit: 1024, config: lim(10, '1 hour') }, async (req, reply) => {
    const a = req.auth!;
    const id = idParam(req);
    try {
      const body = parse(CancelPayoutRequestSchema, req.body);
      const own = await db.one<{ mode: 'test' | 'live' }>('SELECT mode FROM payouts WHERE id = ? AND account_id = ?', id, a.account.id);
      if (!own) throw Errors.notFound('Withdrawal not found.');
      let totp: Awaited<ReturnType<typeof verifyFreshCode>> | undefined;
      if (own.mode === 'live') {
        if (!a.user.email_verified_at) throw new AppError('email_not_verified', 'Verify your email address to cancel a withdrawal.', 403);
        assertTwoStepEnabled(a);
        await requireRecentAuth.call(app, req, reply);
        totp = await verifyFreshCode(ctx, a.user, a.account.id, body.totpCode);
      }
      const { payout } = await cancelPayout(ctx, a.account.id, id, { ...actorOf(req), requestId: req.id }, totp);
      return payout;
    } catch (e) {
      if (e instanceof AppError)
        await audit.record('payout.cancel_refused', actorOf(req), { requestId: req.id, payoutId: id, code: e.code });
      throw e;
    }
  });
}
