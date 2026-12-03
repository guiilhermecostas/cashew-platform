import { PassThrough } from 'node:stream';
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import {
  MEET_LIMITS,
  MeetChatSendSchema,
  MeetCreateSchema,
  MeetInviteSchema,
  MeetInviteeQuerySchema,
  MeetJoinSchema,
  MeetLockSchema,
  MeetPeerId,
  MeetSignalBatchSchema,
  MeetStateSchema,
  isFullAccess,
  type MeetEvent,
  type MeetInvitedDto,
  type MeetJoinedDto,
} from '@cashew/shared';
import type { AuditActor } from '../../lib/audit.js';
import { AppError, Errors, parse } from '../../lib/errors.js';
import { buildIceServers } from '../../lib/ice-servers.js';
import { requireAuth, requireVerifiedEmail } from '../../plugins/guards.js';
import { staffPermissions } from '../admin/access.js';
import { requireStaff, staffActor, staffId } from '../admin/guards.js';
import type { StaffSessionService } from '../admin/session.js';
import { mailInvites, noticeEveryone, searchInvitees } from './invites.js';
import { peerDto, type MeetHub, type Member, type Peer, type Sink } from './hub.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** The open meetings (modules/meet). Created in `buildApp`; tests drive its clock with `app.meet.sweep(now)`. */
    meet: MeetHub;
  }
}

/** How often the sessions of the people in a call are checked again, and how often housekeeping runs. */
const SESSION_CHECK_MS = 20_000;
const SWEEP_MS = 5_000;
/** A stream that cannot keep up (a client that stopped reading) is cut rather than allowed to pile up memory. */
const STREAM_BACKLOG_MAX = 1024 * 1024;

const frame = (id: number, e: MeetEvent) => `id: ${id}\nevent: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`;

/** What differs between the two doors into a meeting: who is let through, who they are, how their requests are counted and recorded. */
interface Door {
  authenticate: preHandlerAsyncHookHandler[];
  member(req: FastifyRequest): Member;
  /** The key of this person's own request ceiling. */
  limitKey(req: FastifyRequest): string;
  ownRate: { staffRate: 'own' } | { accountRate: 'own' };
  audit(req: FastifyRequest, type: 'joined', roomId: string): Promise<void>;
}

/**
 * The calls a person makes IN a meeting, the same for a member of the console and for a platform user who was invited (ADR-0039). The only difference is the
 * door: who may come in, and how the sign-in, the Origin check and the CSRF token of their own session are applied (they are, in both, the realm's own).
 *
 *   POST /join                        take a place in a meeting by its code (the code travels in the body, never in a URL)
 *   GET  /peers/:id/events            the event stream (Server-Sent Events) of that place; reconnects by itself and loses nothing
 *   POST /peers/:id/signal            handshake messages for other people in the meeting
 *   POST /peers/:id/state             microphone / camera / screen on or off (what is locked stays off)
 *   POST /peers/:id/chat              one line to everybody
 *   POST /peers/:id/heartbeat         "I am still here" (also counts as activity for the session)
 *   POST /peers/:id/leave             leave
 */
function registerCalls(app: FastifyInstance, door: Door) {
  const { ctx } = app;
  const { env } = ctx;
  const hub: MeetHub = app.meet;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  // A call is a stream of small requests: its own ceiling per person (the general write ceiling would cut a call short), plus a roomy one per network.
  const own = app.createRateLimit({ max: env.isTest ? 600_000 : 600, timeWindow: '1 minute', keyGenerator: (req) => door.limitKey(req) });
  const ownLimit: preHandlerAsyncHookHandler = async (req) => {
    const r = await own(req);
    if (!r.isAllowed && r.isExceeded)
      throw new AppError('rate_limited', 'Too many requests. Please wait a moment and try again.', 429, undefined, {
        'retry-after': String(r.ttlInSeconds),
      });
  };
  const call = { preHandler: [...door.authenticate, ownLimit], config: { ...door.ownRate, ...lim(3000, '1 minute') } };

  const peerOf = (req: FastifyRequest): Peer => {
    const id = (req.params as { peerId?: string }).peerId ?? '';
    if (!MeetPeerId.safeParse(id).success) throw Errors.notFound('This meeting does not exist or has ended.');
    return hub.peerOf(id, door.member(req).identity);
  };

  app.post('/join', { preHandler: door.authenticate, config: lim(60, '1 minute') }, async (req): Promise<MeetJoinedDto> => {
    const { code } = parse(MeetJoinSchema, req.body);
    const { peer, others } = hub.join(door.member(req), code, Date.now());
    await door.audit(req, 'joined', peer.room.id);
    return {
      peerId: peer.id,
      room: hub.dto(peer.room),
      peers: others.map(peerDto),
      host: peer.room.hostIdentity === peer.identity,
      self: { kind: peer.kind, moderator: peer.moderator },
      locks: hub.locksOf(peer.room),
      chat: [...peer.room.chat],
      iceServers: await buildIceServers(env.meet, peer.identity, {
        onFallback: () => app.log.warn('meet: the relay credentials could not be fetched; this call uses STUN only'),
      }),
    };
  });

  // The event stream. A plain streamed response (not a hijacked socket), so every security header of the app is still added to it.
  app.get('/peers/:peerId/events', { preHandler: door.authenticate, config: lim(60, '1 minute') }, async (req, reply) => {
    const peer = peerOf(req);
    const stream = new PassThrough();
    const sink: Sink = {
      send(id, e) {
        if (stream.destroyed) return;
        if (stream.writableLength > STREAM_BACKLOG_MAX) return void stream.destroy();
        stream.write(frame(id, e));
      },
      close: () => void stream.end(),
    };
    const last = Number(req.headers['last-event-id']);
    const detach = hub.attach(peer, sink, Number.isSafeInteger(last) && last > 0 ? last : 0);
    const keepAlive = setInterval(() => {
      if (!stream.destroyed) stream.write(': keep-alive\n\n');
    }, MEET_LIMITS.keepAliveSeconds * 1000);
    keepAlive.unref();
    const done = () => {
      clearInterval(keepAlive);
      detach(Date.now());
      stream.destroy();
    };
    req.raw.on('close', done);
    stream.on('close', done);
    reply
      .header('content-type', 'text/event-stream; charset=utf-8')
      .header('cache-control', 'no-store, no-transform')
      .header('x-accel-buffering', 'no'); // a proxy in front must not hold the events back
    stream.write('retry: 3000\n\n'); // the browser's own reconnect delay; also the first bytes, so the headers go out at once
    return reply.send(stream);
  });

  app.post('/peers/:peerId/signal', call, async (req) => {
    const peer = peerOf(req);
    const { messages } = parse(MeetSignalBatchSchema, req.body);
    hub.signal(peer, messages);
    return { ok: true };
  });
  app.post('/peers/:peerId/state', call, async (req) => {
    hub.setState(peerOf(req), parse(MeetStateSchema, req.body));
    return { ok: true };
  });
  app.post('/peers/:peerId/chat', call, async (req) => {
    const { text } = parse(MeetChatSendSchema, req.body);
    hub.say(peerOf(req), text, Date.now());
    return { ok: true };
  });
  // Arriving here already counted as activity (the session was refreshed by the realm's hook): there is nothing else to do.
  app.post('/peers/:peerId/heartbeat', call, async (req) => {
    peerOf(req);
    return { ok: true };
  });
  app.post('/peers/:peerId/leave', call, async (req) => {
    hub.leave(peerOf(req), Date.now());
    return { ok: true };
  });
  return { call, lim, peerOf };
}

/** Only a member holding every permission of the console (what an `admin` is) may lock others, invite people and end somebody else's meeting. */
const requireFullAccess: preHandlerAsyncHookHandler = async (req) => {
  if (!req.staff || !isFullAccess(staffPermissions(req.staff.staff))) throw Errors.forbidden('Only an administrator can do this.');
};

/**
 * Meet in the staff console (ADR-0038, ADR-0039): `/api/admin/meet/*`. Any signed-in member may start and join meetings (no permission of its own: it is not
 * about merchants' data); full access adds the moderation. The sign-in, the network allow-list, the Origin check and the CSRF token are the staff realm's
 * (modules/admin/guards.ts).
 *
 *   GET  /rooms                       the meetings opened to the whole team
 *   POST /rooms                       start a meeting
 *   GET  /invitees?q=                 platform users to invite (full access)
 *   POST /peers/:id/invite            let platform users in: named ones (e-mailed) or everybody (a notice in their dashboard) (full access)
 *   POST /peers/:id/lock              lock or unlock the microphone, camera, screen or chat of everybody or of one person (full access)
 *   POST /peers/:id/end               end the meeting for everybody (whoever started it, or full access)
 *   ... and the calls of `registerCalls`
 */
export async function meetRoutes(app: FastifyInstance, opts: { sessions: StaffSessionService }) {
  const { ctx } = app;
  const { audit, env } = ctx;
  const hub: MeetHub = app.meet;
  const member = (req: FastifyRequest): Member => {
    const s = req.staff!;
    return {
      identity: `s:${s.staff.id}`,
      name: s.staff.name,
      sessionId: s.session.id,
      realm: 'staff',
      kind: 'staff',
      moderator: isFullAccess(staffPermissions(s.staff)),
    };
  };
  const { call, lim, peerOf } = registerCalls(app, {
    authenticate: [requireStaff],
    member,
    limitKey: (req) => `staff:${req.staff?.staff.id}:meet`,
    ownRate: { staffRate: 'own' },
    audit: async (req, type, roomId) => void (await audit.record(`admin.meet.${type}`, staffActor(req), { staffId: staffId(req), roomId })),
  });

  app.get('/rooms', { preHandler: requireStaff, config: lim(120, '1 minute') }, async () => ({ data: hub.listed() }));

  app.post('/rooms', { preHandler: requireStaff, config: lim(20, '1 minute') }, async (req) => {
    const room = hub.create(member(req), parse(MeetCreateSchema, req.body), Date.now());
    await audit.record('admin.meet.created', staffActor(req), { staffId: staffId(req), roomId: room.id, listed: room.listed });
    return hub.dto(room);
  });

  app.get('/invitees', { preHandler: [requireStaff, requireFullAccess], config: lim(60, '1 minute') }, async (req) => ({
    data: await searchInvitees(ctx, parse(MeetInviteeQuerySchema, req.query).q),
  }));

  app.post(
    '/peers/:peerId/invite',
    { ...call, preHandler: [...call.preHandler, requireFullAccess] },
    async (req): Promise<MeetInvitedDto> => {
      const peer = peerOf(req);
      const spec = parse(MeetInviteSchema, req.body);
      const { all, added } = hub.invite(peer, spec);
      const room = peer.room;
      const emailed = await mailInvites(ctx, { userIds: added, hostName: peer.name, title: room.title, code: room.code });
      if (all) await noticeEveryone(ctx, { hostName: peer.name, title: room.title, code: room.code, ttlHours: MEET_LIMITS.roomMaxHours });
      await audit.record('admin.meet.invited', staffActor(req), { staffId: staffId(req), roomId: room.id, all, invited: added.length });
      return { all, invited: added.length, emailed };
    },
  );

  app.post('/peers/:peerId/lock', { ...call, preHandler: [...call.preHandler, requireFullAccess] }, async (req) => {
    const peer = peerOf(req);
    const { target, caps, locked } = parse(MeetLockSchema, req.body);
    hub.setLocks(peer, target, caps, locked);
    await audit.record('admin.meet.locked', staffActor(req), {
      staffId: staffId(req),
      roomId: peer.room.id,
      target: target === 'all' ? 'all' : 'person',
      caps,
      locked,
    });
    return { ok: true };
  });

  app.post('/peers/:peerId/end', call, async (req) => {
    const peer = peerOf(req);
    hub.end(peer);
    await audit.record('admin.meet.ended', staffActor(req), { staffId: staffId(req), roomId: peer.room.id });
    return { ok: true };
  });

  // ── housekeeping ──────────────────────────────────────────────────────────
  // Production only: tests move the clock themselves (`app.meet.sweep(now)`, `app.meet.enforceSessions(…)`).
  if (!env.isTest) {
    let checking = false;
    const sweep = setInterval(() => hub.sweep(Date.now()), SWEEP_MS);
    const sessions = setInterval(() => {
      if (checking) return;
      checking = true;
      hub
        .enforceSessions((realm, id) => (realm === 'staff' ? opts.sessions.isLive(id) : app.sessions.isLive(id)), Date.now())
        .catch((e) => app.log.warn({ err: (e as Error)?.name }, 'meet: could not check the sessions of a call'))
        .finally(() => (checking = false));
    }, SESSION_CHECK_MS);
    sweep.unref();
    sessions.unref();
    app.addHook('onClose', async () => {
      clearInterval(sweep);
      clearInterval(sessions);
    });
  }
}

/**
 * Meet for a platform user who was invited (ADR-0039): `/api/meet/*`, in the platform's own realm (the user's own cookie, session and CSRF token). It has
 * nothing of the console: a guest can only see the meetings they were invited to, join one of them, and make the calls of `registerCalls`.
 *
 *   GET /invitations                  the meetings this user was invited to (named, or everybody)
 */
export async function meetGuestRoutes(app: FastifyInstance) {
  const { ctx } = app;
  const { audit } = ctx;
  const hub: MeetHub = app.meet;
  const member = (req: FastifyRequest): Member => {
    const a = req.auth!;
    return {
      identity: `u:${a.user.id}`,
      name: `${a.user.first_name} ${a.user.last_name}`.trim(),
      sessionId: a.session.id,
      realm: 'merchant',
      kind: 'guest',
      moderator: false,
      userId: a.user.id,
    };
  };
  const actor = (req: FastifyRequest): AuditActor => ({
    userId: req.auth!.user.id,
    accountId: req.auth!.account.id,
    ip: req.ip,
    userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
  });
  const { lim } = registerCalls(app, {
    authenticate: [requireAuth, requireVerifiedEmail],
    member,
    limitKey: (req) => `account:${req.auth?.user.id}:meet`,
    ownRate: { accountRate: 'own' },
    audit: async (req, _type, roomId) => void (await audit.record('meet.guest_joined', actor(req), { roomId })),
  });
  app.get('/invitations', { preHandler: [requireAuth, requireVerifiedEmail], config: lim(60, '1 minute') }, async (req) => ({
    data: hub.invitationsFor(req.auth!.user.id),
  }));
}
