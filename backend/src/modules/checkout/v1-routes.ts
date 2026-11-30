import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CreatePaymentSessionRequestSchema,
  CurrencyInputSchema,
  RefundRequestSchema,
  SessionStatusSchema,
  type BalancesResponseSchema,
  type PaymentSessionDto,
} from '@cashew/shared';
import { AppError, Errors, parse } from '../../lib/errors.js';
import { clientKey } from '../../lib/client-key.js';
import { parseWithMbwayCodes } from './mbway-parse.js';
import { registerApiKeyAuth } from '../../plugins/api-key.js';
import { registerPixOutV1 } from '../pix-out/v1-routes.js';
import { SETTLEMENT_DAYS, balancesFor } from '../payments/ledger.js';
import { IDEMPOTENCY_KEY_RE, IdempotencyStore, requestHash } from './idempotency.js';
import {
  PAYMENT_ID_RE,
  createSession,
  expireDue,
  freshSession,
  listSessions,
  loadSession,
  refundSession,
  toSessionDto,
} from './service.js';

const ListQuerySchema = z.object({
  status: SessionStatusSchema.optional(),
  currency: CurrencyInputSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
});

/**
 * Public API for merchants' servers, mounted at /v1 (outside /api: no cookies, no Origin/CSRF, no CORS).
 * Authenticated by `Authorization: Bearer sk_test_… | sk_live_…`; everything is scoped by the key's account AND mode.
 */
export async function v1Routes(app: FastifyInstance) {
  const { ctx } = app;
  const { db, env } = ctx;
  const store = new IdempotencyStore(db);
  registerApiKeyAuth(app, ctx);

  // Per-key limits (key id; IP as a fallback). The global per-IP limit is switched off for these routes (config.rateLimit = false).
  const perKey = (req: FastifyRequest) => req.apiKey?.keyId ?? clientKey(req.ip);
  const relax = (n: number) => (env.isTest ? n * 1000 : n);
  const limiter = (max: number) => {
    const check = app.createRateLimit({ max: relax(max), timeWindow: '1 minute', keyGenerator: perKey });
    return async (req: FastifyRequest) => {
      const r = await check(req);
      if (!r.isAllowed && r.isExceeded)
        throw new AppError('rate_limited', 'Too many requests. Please wait a moment and try again.', 429, undefined, {
          'retry-after': String(r.ttlInSeconds),
        });
    };
  };
  const general = limiter(100);
  const creating = limiter(30);
  app.addHook('onRequest', general);
  const OFF = { rateLimit: false } as const;

  const idParam = (req: { params: unknown }): string => {
    const id = (req.params as { id?: unknown }).id;
    if (typeof id !== 'string' || !PAYMENT_ID_RE.test(id)) throw Errors.notFound('Payment session not found.');
    return id;
  };
  const actor = (req: FastifyRequest) => ({
    accountId: req.apiKey!.accountId,
    ip: req.ip,
    userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
  });
  const scope = (req: FastifyRequest) => ({ accountId: req.apiKey!.accountId, mode: req.apiKey!.mode });

  app.post('/payment-sessions', { config: OFF, onRequest: creating }, async (req, reply) => {
    const body = parseWithMbwayCodes(CreatePaymentSessionRequestSchema, req.body);
    const { accountId, mode, keyId } = req.apiKey!;

    const raw = req.headers['idempotency-key'];
    if (raw !== undefined && (typeof raw !== 'string' || !IDEMPOTENCY_KEY_RE.test(raw)))
      throw Errors.validation('Invalid Idempotency-Key header.', {
        'Idempotency-Key': 'Use 1 to 64 characters: letters, numbers, "_" or "-"',
      });
    const idem = typeof raw === 'string' ? raw : null;

    if (idem) {
      const s = await store.start(accountId, idem, requestHash(mode, 'POST', '/v1/payment-sessions', body));
      if (s.kind === 'conflict')
        throw new AppError(
          'idempotency_conflict',
          s.inProgress
            ? 'A request with this Idempotency-Key is still being processed.'
            : 'This Idempotency-Key was already used with a different request.',
          409,
        );
      if (s.kind === 'replay') {
        // Rebuild the CURRENT state of the original session (its status may have changed since the first response).
        const stored = JSON.parse(s.json) as PaymentSessionDto;
        const row = await loadSession(ctx, stored.id, { accountId, mode });
        const dto = row ? toSessionDto(ctx, await freshSession(ctx, row)) : stored;
        return reply.status(s.status).header('idempotent-replayed', 'true').send(dto);
      }
    }
    try {
      const dto = await createSession(ctx, { accountId, mode, body, via: 'api', keyId, actor: actor(req) });
      if (idem) await store.finish(accountId, idem, 201, JSON.stringify(dto));
      return reply.status(201).send(dto);
    } catch (e) {
      if (idem) await store.release(accountId, idem);
      throw e;
    }
  });

  app.get('/payment-sessions/:id', { config: OFF }, async (req) => {
    const row = await loadSession(ctx, idParam(req), scope(req));
    if (!row) throw Errors.notFound('Payment session not found.');
    return toSessionDto(ctx, await freshSession(ctx, row));
  });

  app.get('/payment-sessions', { config: OFF }, async (req) => {
    const q = parse(ListQuerySchema, req.query);
    const s = scope(req);
    await expireDue(ctx, { accountId: s.accountId, limit: 50 });
    const { page, nextCursor } = await listSessions(ctx, s.accountId, s.mode, q);
    return { data: page.map((r) => toSessionDto(ctx, r)), nextCursor };
  });

  app.post('/payment-sessions/:id/refunds', { config: OFF }, async (req, reply) => {
    const id = idParam(req);
    const body = parse(RefundRequestSchema, req.body);
    const refund = await refundSession(ctx, { ...scope(req), paymentId: id, amount: body.amount, via: 'api' });
    return reply.status(201).send(refund);
  });

  app.get('/balance', { config: OFF }, async (req): Promise<z.infer<typeof BalancesResponseSchema>> => {
    const { accountId, mode } = req.apiKey!;
    return { mode, balances: await balancesFor(db, accountId, mode), settlementDays: SETTLEMENT_DAYS };
  });

  // PIX OUT (ADR-0034): withdrawals to any Pix key. A tighter ceiling than payment sessions: it moves money out.
  registerPixOutV1(app, ctx, { creating: limiter(10), off: OFF });
}
