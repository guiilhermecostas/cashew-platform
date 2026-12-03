import type { FastifyInstance } from 'fastify';
import { ResetCompleteRequestSchema, ResetStartRequestSchema, StaffResetStartSchema, type ResetStartResponse } from '@cashew/shared';
import { parse } from '../../../lib/errors.js';
import { guard, staffActor } from '../guards.js';
import { idParam, STAFF_ID } from '../query.js';
import type { StaffSessionService } from '../session.js';
import { cancelReset, completeReset, resendReset, startReset, startResetLink } from './service.js';

const ORIGIN_ONLY = { csrf: 'origin-only' as const };

/**
 * Resetting a member's sign-in (ADR-0041). Two groups of routes in the staff realm:
 *  - for members with `staff:manage`: start (needs a fresh authenticator code in the body), send the link again and cancel (both need the step-up window);
 *  - for the member, WITHOUT a session (`/resets/start`, `/resets/complete`): Origin-checked like the sign-in routes, subject to the network allow-list,
 *    tightly rate-limited, and answering the same for every link that is not usable.
 */
export async function resetRoutes(app: FastifyInstance, opts: { sessions: StaffSessionService }) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const memberId = (req: { params: unknown }) => idParam((req.params as { id?: string }).id, STAFF_ID, 'Staff member not found.');

  app.post('/staff/:id/reset', { preHandler: guard('staff:manage'), config: lim(20, '1 hour') }, async (req, reply) =>
    reply
      .status(201)
      .send(await startReset(ctx, opts.sessions, req.staff!, staffActor(req), memberId(req), parse(StaffResetStartSchema, req.body))),
  );
  app.post('/staff/:id/reset/resend', { preHandler: guard('staff:manage', { stepUp: true }), config: lim(30, '1 hour') }, async (req) =>
    resendReset(ctx, req.staff!, staffActor(req), memberId(req)),
  );
  app.delete('/staff/:id/reset', { preHandler: guard('staff:manage', { stepUp: true }), config: lim(30, '1 hour') }, async (req) =>
    cancelReset(ctx, req.staff!, staffActor(req), memberId(req)),
  );

  // ── the member ────────────────────────────────────────────────────────────
  app.post('/resets/start', { config: { ...ORIGIN_ONLY, ...lim(20, '10 minutes') } }, async (req): Promise<ResetStartResponse> =>
    startResetLink(ctx, parse(ResetStartRequestSchema, req.body).token),
  );
  app.post('/resets/complete', { config: { ...ORIGIN_ONLY, ...lim(10, '10 minutes') } }, async (req) => {
    const result = await completeReset(ctx, staffActor(req), parse(ResetCompleteRequestSchema, req.body));
    return { ok: true, email: result.email };
  });
}
