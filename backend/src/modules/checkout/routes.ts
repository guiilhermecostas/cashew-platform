import type { FastifyInstance } from 'fastify';
import {
  DashboardCreateSessionRequestSchema,
  MbwayStartRequestSchema,
  PixStartRequestSchema,
  SandboxConfirmRequestSchema,
  type CheckoutStatusSchema,
} from '@cashew/shared';
import type { z } from 'zod';
import { AppError, Errors, parse } from '../../lib/errors.js';
import { actorOf, requireAuth, requireNotBlocked, requireVerifiedEmail } from '../../plugins/guards.js';
import { assertModeAllowed } from '../payments/payments.js';
import { mbwayDtoOf, methodsOf } from './mbway-dto.js';
import { parseWithMbwayCodes, parseWithPixCodes } from './mbway-parse.js';
import { startMbway } from './mbway.js';
import { pixCheckoutDtoOf } from './pix-dto.js';
import { startPix } from './pix.js';
import {
  PAYMENT_ID_RE,
  confirmSandbox,
  createSession,
  freshSession,
  isPayable,
  loadSession,
  sessionStatusOf,
  toCheckoutDto,
} from './service.js';

/**
 * Registered with prefix /api.
 *  - Public hosted-checkout endpoints (no authentication: the unguessable session id is the capability).
 *  - The dashboard's "create payment link" (cookie session + CSRF).
 */
export async function checkoutRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { env } = ctx;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });

  /** Validated BEFORE any query: a malformed id is reported exactly like an unknown one. */
  const idParam = (req: { params: unknown }): string => {
    const id = (req.params as { id?: unknown }).id;
    if (typeof id !== 'string' || !PAYMENT_ID_RE.test(id)) throw Errors.notFound('Payment not found.');
    return id;
  };
  const load = async (req: { params: unknown }) => {
    const row = await loadSession(ctx, idParam(req));
    if (!row) throw Errors.notFound('Payment not found.');
    return freshSession(ctx, row);
  };

  // ── dashboard ───────────────────────────────────────────────────────────
  app.post('/payment-sessions', { preHandler: [requireAuth, requireNotBlocked], config: lim(30, '1 minute') }, async (req, reply) => {
    const { mode, ...body } = parseWithMbwayCodes(DashboardCreateSessionRequestSchema, req.body);
    const a = req.auth!;
    if (mode === 'live') {
      assertModeAllowed(a.account.kyc_status, 'live'); // KYC approved, re-checked on every request
      await requireVerifiedEmail.call(app, req, reply);
    }
    const dto = await createSession(ctx, { accountId: a.account.id, mode, body, via: 'dashboard', actor: actorOf(req) });
    return reply.status(201).send(dto);
  });

  // ── hosted checkout (public) ────────────────────────────────────────────
  app.get('/checkout/:id', { config: lim(30, '1 minute') }, async (req) => toCheckoutDto(ctx, await load(req)));

  // Polled by the checkout page after the customer paid; a little looser than the rest.
  app.get('/checkout/:id/status', { config: lim(120, '1 minute') }, async (req): Promise<z.infer<typeof CheckoutStatusSchema>> => {
    const row = await load(req);
    return {
      status: sessionStatusOf(row),
      failureCode: row.failure_code,
      returnUrl: row.return_url,
      mbway: mbwayDtoOf(row),
      pix: pixCheckoutDtoOf(row),
    };
  });

  // The customer starts the MB WAY payment from the hosted page: name, phone and NIF. Not cookie-authenticated, so Origin is checked but no CSRF token.
  // Tight limits (per IP here; per link and per phone inside startMbway): nobody can use this to bother a stranger's phone.
  app.post('/checkout/:id/mbway', { config: { csrf: 'origin-only', ...lim(10, '1 minute') } }, async (req) => {
    const customer = parseWithMbwayCodes(MbwayStartRequestSchema, req.body);
    const row = await load(req);
    if (!methodsOf(row.payment_methods).includes('mbway')) throw Errors.notFound('Payment not found.');
    await startMbway(ctx, row, customer, {
      via: 'checkout',
      actor: { accountId: row.account_id, ip: req.ip, userAgent: (req.headers['user-agent'] as string | undefined) ?? null },
    });
    const after = (await loadSession(ctx, row.id))!;
    const out: z.infer<typeof CheckoutStatusSchema> = {
      status: sessionStatusOf(after),
      failureCode: after.failure_code,
      returnUrl: after.return_url,
      mbway: mbwayDtoOf(after),
    };
    return out;
  });

  // The customer asks for the Pix code from the hosted page: name, CPF or CNPJ, and an e-mail unless the link already has one. Not cookie-authenticated, so Origin
  // is checked but no CSRF token. Tight limits (per IP here; per link and per document inside startPix).
  app.post('/checkout/:id/pix', { config: { csrf: 'origin-only', ...lim(10, '1 minute') } }, async (req) => {
    const customer = parseWithPixCodes(PixStartRequestSchema, req.body);
    const row = await load(req);
    if (!methodsOf(row.payment_methods).includes('pix')) throw Errors.notFound('Payment not found.');
    await startPix(ctx, row, customer, {
      via: 'checkout',
      actor: { accountId: row.account_id, ip: req.ip, userAgent: (req.headers['user-agent'] as string | undefined) ?? null },
    });
    const after = (await loadSession(ctx, row.id))!;
    const out: z.infer<typeof CheckoutStatusSchema> = {
      status: sessionStatusOf(after),
      failureCode: after.failure_code,
      returnUrl: after.return_url,
      pix: pixCheckoutDtoOf(after),
    };
    return out;
  });

  // Sandbox gateway only (test mode without Stripe keys). Not cookie-authenticated, so it needs the Origin check but no CSRF token.
  app.post('/checkout/:id/sandbox-confirm', { config: { csrf: 'origin-only', ...lim(20, '1 minute') } }, async (req) => {
    const { scenario } = parse(SandboxConfirmRequestSchema, req.body);
    const row = await load(req);
    if (row.provider !== 'sandbox' || row.mode !== 'test' || !methodsOf(row.payment_methods).includes('card'))
      throw Errors.notFound('Payment not found.');
    if (!isPayable(row)) throw new AppError('conflict', 'This payment link can no longer be paid.', 409);
    // Concurrent confirmations queue up inside confirmSandbox (row lock); only the one that changed something is a payment attempt: the rest are too late.
    if ((await confirmSandbox(ctx, row, scenario)) !== 'applied')
      throw new AppError('conflict', 'This payment link can no longer be paid.', 409);
    const after = (await loadSession(ctx, row.id))!;
    const out: z.infer<typeof CheckoutStatusSchema> = {
      status: sessionStatusOf(after),
      failureCode: after.failure_code,
      returnUrl: after.return_url,
    };
    return out;
  });
}
