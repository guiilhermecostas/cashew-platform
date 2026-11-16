import type { FastifyInstance } from 'fastify';
import {
  TeamInviteAcceptRequestSchema,
  TeamInviteCreateSchema,
  TeamInviteStartRequestSchema,
  TeamPermissionsUpdateSchema,
  TeamRemoveSchema,
  type TeamInviteStartResponse,
} from '@cashew/shared';
import { parse } from '../../lib/errors.js';
import { actorOf, requireAuth, requireNotBlocked, requireVerifiedEmail } from '../../plugins/guards.js';
import { acceptInvite, createInvite, resendInvite, revokeInvite, startInvite } from './invites.js';
import { getTeam, removeMember, setMemberPermissions } from './members.js';

const ORIGIN_ONLY = { csrf: 'origin-only' as const };

/**
 * The team of a merchant account (ADR-0026): who is on it, invitations, and what each person may do. Two groups of routes:
 *  - for the signed-in person who may manage the team (the permission is enforced by plugins/team-access.ts, from its one table): list, create an
 *    invitation (a fresh authenticator code in the body is the confirmation), re-send, revoke, change a member's access, remove a member;
 *  - for the invitee, WITHOUT a session (`/api/auth/team-invite/*`): Origin-checked like the sign-in routes, tightly rate-limited, and answering the
 *    same for every link that is not usable.
 */
export async function teamRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: ctx.env.isTest ? max * 1000 : max, timeWindow } });
  const idOf = (req: { params: unknown }) => String((req.params as { id?: string }).id ?? '');
  const manage = [requireAuth, requireVerifiedEmail];
  const change = [requireAuth, requireVerifiedEmail, requireNotBlocked];

  app.get('/api/team', { preHandler: manage, config: lim(120, '1 minute') }, async (req) => getTeam(ctx, req.auth!));
  app.post('/api/team/invites', { preHandler: change, bodyLimit: 4 * 1024, config: lim(30, '1 hour') }, async (req, reply) =>
    reply.status(201).send(await createInvite(ctx, req.auth!, actorOf(req), parse(TeamInviteCreateSchema, req.body))),
  );
  app.post('/api/team/invites/:id/resend', { preHandler: change, bodyLimit: 1024, config: lim(30, '1 hour') }, async (req) =>
    resendInvite(ctx, req.auth!, actorOf(req), idOf(req)),
  );
  app.delete('/api/team/invites/:id', { preHandler: change, bodyLimit: 1024, config: lim(60, '1 hour') }, async (req) =>
    revokeInvite(ctx, req.auth!, actorOf(req), idOf(req)),
  );
  app.patch('/api/team/members/:id', { preHandler: change, bodyLimit: 4 * 1024, config: lim(30, '1 hour') }, async (req) =>
    setMemberPermissions(ctx, req.auth!, actorOf(req), idOf(req), parse(TeamPermissionsUpdateSchema, req.body)),
  );
  app.post('/api/team/members/:id/remove', { preHandler: change, bodyLimit: 1024, config: lim(30, '1 hour') }, async (req) =>
    removeMember(ctx, req.auth!, actorOf(req), idOf(req), parse(TeamRemoveSchema, req.body)),
  );

  // ── the invitee ───────────────────────────────────────────────────────────
  app.post(
    '/api/auth/team-invite/start',
    { bodyLimit: 1024, config: { ...ORIGIN_ONLY, ...lim(20, '10 minutes') } },
    async (req): Promise<TeamInviteStartResponse> => startInvite(ctx, parse(TeamInviteStartRequestSchema, req.body).token),
  );
  app.post(
    '/api/auth/team-invite/accept',
    { bodyLimit: 4 * 1024, config: { ...ORIGIN_ONLY, ...lim(10, '10 minutes') } },
    async (req, reply) => {
      const result = await acceptInvite(ctx, actorOf(req), parse(TeamInviteAcceptRequestSchema, req.body));
      return reply.status(201).send({ ok: true, email: result.email });
    },
  );
}
