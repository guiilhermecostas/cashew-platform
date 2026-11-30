import type { FastifyInstance } from 'fastify';
import {
  PayoutAccountConfirmSchema,
  PayoutAccountRemoveSchema,
  PayoutAccountRequestBodySchema,
  PixKeyAccountRequestBodySchema,
  isPixAccountBody,
  type PayoutAccountList,
  type PayoutAccountRequestResponse,
} from '@cashew/shared';
import { Errors, parse } from '../../lib/errors.js';
import { actorOf, requireAuth, requireRecentAuth } from '../../plugins/guards.js';
import { listPayoutAccounts } from './accounts.js';
import { PayoutAccountService, type Principal } from './service.js';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Payout accounts (USDT wallets) added AFTER identity approval (Settings > Payouts). Every query is scoped by the session's account; another account's ids are 404.
 * Approving or rejecting an account is NOT here: it is done by Cash.ew staff through an internal tool (see review.ts).
 */
export async function payoutAccountRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const svc = new PayoutAccountService(ctx);
  app.addHook('preHandler', requireAuth);

  const who = (req: Parameters<typeof actorOf>[0]): Principal => ({ user: req.auth!.user, account: req.auth!.account });
  const idParam = (req: { params: unknown }): string => {
    const id = (req.params as { id?: unknown }).id;
    if (typeof id !== 'string' || !ID_RE.test(id)) throw Errors.notFound();
    return id;
  };

  app.get('/', async (req): Promise<PayoutAccountList> => ({ data: await listPayoutAccounts(ctx.db, req.auth!.account.id) }));

  app.post('/requests', { config: lim(10, '1 hour') }, async (req, reply): Promise<PayoutAccountRequestResponse> => {
    const p = who(req);
    svc.assertAllowed(p); // identity, then two-factor, then the password step-up, then validation: the UI can tell the user exactly what is missing
    await requireRecentAuth.call(app, req, reply);
    const body = isPixAccountBody(req.body)
      ? parse(PixKeyAccountRequestBodySchema, req.body)
      : parse(PayoutAccountRequestBodySchema, req.body);
    reply.status(201);
    return svc.start(p, body, actorOf(req));
  });

  app.post('/requests/:id/confirm', { config: lim(15, '15 minutes') }, async (req) => {
    const body = parse(PayoutAccountConfirmSchema, req.body);
    const done = await svc.confirm(who(req), idParam(req), body, actorOf(req));
    return { ok: true as const, ...done };
  });

  app.post('/requests/:id/resend', { config: lim(10, '1 hour') }, async (req): Promise<PayoutAccountRequestResponse> => {
    return svc.resend(who(req), idParam(req), actorOf(req));
  });

  /** POST (not DELETE) because the authenticator code travels in the body. */
  app.post('/:id/remove', { config: lim(10, '1 hour') }, async (req, reply) => {
    const p = who(req);
    svc.assertAllowed(p);
    await requireRecentAuth.call(app, req, reply);
    const raw = req.body as Record<string, unknown> | null | undefined;
    const body = raw && Object.keys(raw).length > 0 ? parse(PayoutAccountRemoveSchema, raw) : null; // a rejected account is only dismissed: no code
    await svc.remove(p, idParam(req), body, actorOf(req));
    return { data: await listPayoutAccounts(ctx.db, p.account.id) } satisfies PayoutAccountList;
  });
}
