import type { FastifyInstance } from 'fastify';
import {
  InviteAcceptRequestSchema,
  InviteStartRequestSchema,
  StaffInviteCreateSchema,
  StaffPermissionsUpdateSchema,
  type InviteStartResponse,
} from '@cashew/shared';
import { parse } from '../../../lib/errors.js';
import { guard, staffActor } from '../guards.js';
import { idParam, STAFF_ID } from '../query.js';
import { setStaffPermissions } from '../staff.js';
import { acceptInvite, createInvite, listInvites, resendInvite, revokeInvite, startInvite } from './service.js';

const ORIGIN_ONLY = { csrf: 'origin-only' as const };

/**
 * Invitations and per-member access (ADR-0023). Two groups of routes in the staff realm:
 *  - for members with `staff:manage`: list, create (needs a fresh authenticator code), re-send, revoke, and change a member's access;
 *  - for the invitee, WITHOUT a session (`/invites/start`, `/invites/accept`): Origin-checked like the sign-in routes, subject to the network allow-list,
 *    tightly rate-limited, and answering the same for every link that is not usable.
 */
export async function inviteRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });

  app.get('/staff/invites', { preHandler: guard('staff:manage') }, async () => ({ data: await listInvites(ctx) }));

  // Creating an invitation and changing access carry a FRESH single-use authenticator code in the body: that code is the confirmation (the step-up
  // window would only make the member enter two codes in a row, like the acquirer keys: ADR-0019). Re-sending and revoking have no code: they need the window.
  app.post('/staff/invites', { preHandler: guard('staff:manage'), config: lim(30, '1 hour') }, async (req, reply) =>
    reply.status(201).send(await createInvite(ctx, req.staff!, staffActor(req), parse(StaffInviteCreateSchema, req.body))),
  );
  app.post('/staff/invites/:id/resend', { preHandler: guard('staff:manage', { stepUp: true }), config: lim(30, '1 hour') }, async (req) =>
    resendInvite(ctx, req.staff!, staffActor(req), String((req.params as { id?: string }).id ?? '')),
  );
  app.delete('/staff/invites/:id', { preHandler: guard('staff:manage', { stepUp: true }), config: lim(60, '1 hour') }, async (req) =>
    revokeInvite(ctx, req.staff!, staffActor(req), String((req.params as { id?: string }).id ?? '')),
  );

  app.patch('/staff/:id/permissions', { preHandler: guard('staff:manage'), config: lim(30, '1 hour') }, async (req) =>
    setStaffPermissions(
      ctx,
      req.staff!,
      staffActor(req),
      idParam((req.params as { id?: string }).id, STAFF_ID, 'Staff member not found.'),
      parse(StaffPermissionsUpdateSchema, req.body),
    ),
  );

  // ── the invitee ───────────────────────────────────────────────────────────
  app.post('/invites/start', { config: { ...ORIGIN_ONLY, ...lim(20, '10 minutes') } }, async (req): Promise<InviteStartResponse> =>
    startInvite(ctx, parse(InviteStartRequestSchema, req.body).token),
  );
  app.post('/invites/accept', { config: { ...ORIGIN_ONLY, ...lim(10, '10 minutes') } }, async (req, reply) => {
    const result = await acceptInvite(ctx, staffActor(req), parse(InviteAcceptRequestSchema, req.body));
    return reply.status(201).send({ ok: true, email: result.email });
  });
}
