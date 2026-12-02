import { PassThrough } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  MEET_LIMITS,
  MeetJoinSchema,
  MeetCreateSchema,
  MeetPeerId,
  MeetSignalBatchSchema,
  MeetStateSchema,
  type MeetEvent,
  type MeetJoinedDto,
} from '@cashew/shared';
import { AppError, Errors, parse } from '../../lib/errors.js';
import { buildIceServers } from '../../lib/ice-servers.js';
import { requireStaff, staffActor, staffId } from '../admin/guards.js';
import type { StaffSessionService } from '../admin/session.js';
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

/**
 * Meet in the staff console (ADR-0038): `/api/admin/meet/*`. Any signed-in member may use it (no permission of its own: it is not about merchants' data).
 * The sign-in, the network allow-list, the Origin check and the CSRF token are the staff realm's (modules/admin/guards.ts); the code of a meeting never
 * appears in a URL (it travels in a request body), so it is in no log.
 *
 *   GET  /rooms                       the meetings opened to the whole team
 *   POST /rooms                       start a meeting
 *   POST /join                        take a place in a meeting by its code
 *   GET  /peers/:id/events            the event stream (Server-Sent Events) of that place; reconnects by itself and loses nothing
 *   POST /peers/:id/signal            handshake messages for other people in the meeting
 *   POST /peers/:id/state             microphone / camera / screen on or off
 *   POST /peers/:id/heartbeat         "I am still here" (also counts as activity for the staff session)
 *   POST /peers/:id/leave             leave; POST /peers/:id/end ends the meeting for everybody (whoever started it)
 */
export async function meetRoutes(app: FastifyInstance, opts: { sessions: StaffSessionService }) {
  const { ctx } = app;
  const { audit, env } = ctx;
  const hub: MeetHub = app.meet;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  // A call is a stream of small requests: its own ceiling per member (the general write ceiling would cut a call short), plus a roomy one per network.
  const own = app.createRateLimit({
    max: env.isTest ? 600_000 : 600,
    timeWindow: '1 minute',
    keyGenerator: (req) => `staff:${req.staff?.staff.id}:meet`,
  });
  const ownLimit = async (req: FastifyRequest) => {
    const r = await own(req);
    if (!r.isAllowed && r.isExceeded)
      throw new AppError('rate_limited', 'Too many requests. Please wait a moment and try again.', 429, undefined, {
        'retry-after': String(r.ttlInSeconds),
      });
  };
  const call = { preHandler: [requireStaff, ownLimit], config: { staffRate: 'own' as const, ...lim(3000, '1 minute') } };

  const member = (req: FastifyRequest): Member => ({ id: staffId(req), name: req.staff!.staff.name, sessionId: req.staff!.session.id });
  const peerOf = (req: FastifyRequest): Peer => {
    const id = (req.params as { peerId?: string }).peerId ?? '';
    if (!MeetPeerId.safeParse(id).success) throw Errors.notFound('This meeting does not exist or has ended.');
    return hub.peerOf(id, staffId(req));
  };

  app.get('/rooms', { preHandler: requireStaff, config: lim(120, '1 minute') }, async () => ({ data: hub.listed() }));

  app.post('/rooms', { preHandler: requireStaff, config: lim(20, '1 minute') }, async (req) => {
    const room = hub.create(member(req), parse(MeetCreateSchema, req.body), Date.now());
    await audit.record('admin.meet.created', staffActor(req), { staffId: staffId(req), roomId: room.id, listed: room.listed });
    return hub.dto(room);
  });

  app.post('/join', { preHandler: requireStaff, config: lim(60, '1 minute') }, async (req): Promise<MeetJoinedDto> => {
    const { code } = parse(MeetJoinSchema, req.body);
    const { peer, others } = hub.join(member(req), code, Date.now());
    await audit.record('admin.meet.joined', staffActor(req), { staffId: staffId(req), roomId: peer.room.id });
    return {
      peerId: peer.id,
      room: hub.dto(peer.room),
      peers: others.map(peerDto),
      host: peer.room.hostStaffId === peer.staffId,
      iceServers: await buildIceServers(env.meet, peer.staffId, {
        onFallback: () => app.log.warn('meet: the relay credentials could not be fetched; this call uses STUN only'),
      }),
    };
  });

  // The event stream. A plain streamed response (not a hijacked socket), so every security header of the app is still added to it.
  app.get('/peers/:peerId/events', { preHandler: requireStaff, config: lim(60, '1 minute') }, async (req, reply) => {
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
  // Arriving here already counted as activity (the staff session was refreshed by the realm's hook): there is nothing else to do.
  app.post('/peers/:peerId/heartbeat', call, async (req) => {
    peerOf(req);
    return { ok: true };
  });
  app.post('/peers/:peerId/leave', call, async (req) => {
    hub.leave(peerOf(req), Date.now());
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
        .enforceSessions((id) => opts.sessions.isLive(id), Date.now())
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
