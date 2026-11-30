import type { FastifyInstance, FastifyRequest } from 'fastify';
import { CreatePixOutRequestSchema, ListPixPayoutsQuerySchema, PIX_OUT_IDEMPOTENCY_RE, type PixPayoutApiDto } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors, parse } from '../../lib/errors.js';
import { decodeCursor, pageOf } from '../payments/cursor.js';
import { syncPayoutStatuses, type PayoutRow } from '../payments/payouts.js';
import { createPixPayout, findPixIdempotent, pixRequestHash } from './create.js';
import { pixOutLimits, toPixApiDto } from './dto.js';

const PAYOUT_ID = /^po_[A-Za-z0-9_-]{16,40}$/;

/**
 * PIX OUT on the public API (`/v1/pix-payouts`, ADR-0034, docs/pix-out.md): the merchant's SERVER asks for a withdrawal to ANY Pix key with a secret API key.
 * Registered inside the `/v1` plugin, so the key is already resolved (`req.apiKey`: account + mode + key id), per-key rate limits apply and cookies are never read.
 *
 * What stands between a request and the money: the secret key (live keys only if created WITH the PIX OUT permission), both switches (staff, then the owner) and
 * their cool-off, a REQUIRED `Idempotency-Key` (the same key + request returns the first withdrawal, another request under it is a 409, a database unique index
 * makes two withdrawals impossible), a strict body (unknown fields refused; the key is validated for its type), the terms (fee, minimum), the limits (one
 * transfer, 24 hours, per hour, a repeated recipient), the balance under the account lock, and a staff approval above the threshold. Every refusal answers a
 * stable error code and is audited; a key is never written to a log, an audit event or a webhook (only its masked label).
 * A TEST key is a simulation: the same checks of shape and balance, nobody is paid.
 */
export function registerPixOutV1(
  app: FastifyInstance,
  ctx: Ctx,
  deps: { creating: (req: FastifyRequest) => Promise<void>; off: { rateLimit: false } },
): void {
  const { db } = ctx;
  const idParam = (req: { params: unknown }): string => {
    const id = (req.params as { id?: unknown }).id;
    if (typeof id !== 'string' || !PAYOUT_ID.test(id)) throw Errors.notFound('Pix payout not found.');
    return id;
  };
  const actor = (req: FastifyRequest) => ({
    accountId: req.apiKey!.accountId,
    ip: req.ip,
    userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
  });

  app.post('/pix-payouts', { config: deps.off, onRequest: deps.creating, bodyLimit: 4 * 1024 }, async (req, reply) => {
    const { accountId, mode, keyId } = req.apiKey!;
    const refuse = async (e: unknown): Promise<never> => {
      if (e instanceof AppError) await ctx.audit.record('pix_out.refused', actor(req), { requestId: req.id, code: e.code, keyId, mode });
      throw e;
    };
    try {
      const idem = req.headers['idempotency-key'];
      if (typeof idem !== 'string' || !PIX_OUT_IDEMPOTENCY_RE.test(idem))
        throw Errors.validation(
          'Send an Idempotency-Key header: 16 to 64 characters (letters, digits, - and _), new for every withdrawal.',
          { 'Idempotency-Key': 'Required: 16-64 characters' },
        );
      const body = parse(CreatePixOutRequestSchema, req.body);
      const hash = pixRequestHash(ctx.env, {
        mode,
        net: body.amount,
        destination: `${body.keyType}:${body.key}`,
        description: body.description ?? null,
        metadata: body.metadata,
      });

      // A retry of a request that already succeeded returns that withdrawal and stops here: it costs nothing and checks nothing else.
      const prior = await findPixIdempotent(ctx, accountId, idem, hash);
      if (prior) return reply.status(200).header('idempotent-replayed', 'true').send(toPixApiDto(prior));

      const { row, replayed } = await createPixPayout(ctx, {
        accountId,
        mode,
        net: body.amount,
        destination: { via: 'key', keyType: body.keyType, key: body.key },
        source: 'api',
        apiKeyId: keyId,
        description: body.description ?? null,
        ...(body.metadata ? { metadata: body.metadata } : {}),
        idempotencyKey: idem,
        requestHash: hash,
        ip: req.ip,
      });
      if (replayed) return reply.status(200).header('idempotent-replayed', 'true').send(toPixApiDto(row));
      await ctx.audit.record('pix_out.requested', actor(req), {
        requestId: req.id,
        payoutId: row.id,
        keyId,
        mode,
        amount: Number(row.amount),
        fee: Number(row.fee),
        keyType: row.pix_key_type,
        needsApproval: !!row.needs_approval,
      });
      return reply.status(201).send(toPixApiDto(row));
    } catch (e) {
      return refuse(e);
    }
  });

  app.get('/pix-payouts/limits', { config: deps.off }, async (req) => {
    const { accountId, mode } = req.apiKey!;
    return pixOutLimits(db, accountId, mode);
  });

  app.get('/pix-payouts/:id', { config: deps.off }, async (req): Promise<PixPayoutApiDto> => {
    const { accountId, mode } = req.apiKey!;
    await syncPayoutStatuses(ctx, accountId);
    const r = await db.one<PayoutRow>(
      "SELECT * FROM payouts WHERE id = ? AND account_id = ? AND mode = ? AND rail = 'pix'",
      idParam(req),
      accountId,
      mode,
    );
    if (!r) throw Errors.notFound('Pix payout not found.');
    return toPixApiDto(r);
  });

  app.get('/pix-payouts', { config: deps.off }, async (req) => {
    const { accountId, mode } = req.apiKey!;
    const q = parse(ListPixPayoutsQuerySchema, req.query);
    await syncPayoutStatuses(ctx, accountId);
    const cur = decodeCursor(q.cursor);
    // `pending_review` is a view of `pending` + needs approval + not yet approved; the other statuses are the stored ones.
    const filter =
      q.status === 'pending_review'
        ? " AND status = 'pending' AND needs_approval AND approved_at IS NULL"
        : q.status === 'pending'
          ? " AND status = 'pending' AND NOT (needs_approval AND approved_at IS NULL)"
          : q.status
            ? ' AND status = ?'
            : '';
    const rows = await db.all<PayoutRow>(
      `SELECT * FROM payouts WHERE account_id = ? AND mode = ? AND rail = 'pix'${filter}${cur ? ' AND (created_at < ? OR (created_at = ? AND id < ?))' : ''} ORDER BY created_at DESC, id DESC LIMIT ?`,
      accountId,
      mode,
      ...(q.status && q.status !== 'pending_review' && q.status !== 'pending' ? [q.status] : []),
      ...(cur ? [cur.at, cur.at, cur.id] : []),
      q.limit + 1,
    );
    const { page, nextCursor } = pageOf(rows, q.limit);
    return { data: page.map((r) => toPixApiDto(r)), nextCursor };
  });
}
