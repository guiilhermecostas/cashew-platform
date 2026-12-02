import { randomBytes, randomInt } from 'node:crypto';
import {
  MEET_CODE_ALPHABET,
  MEET_LIMITS,
  type MeetCloseReason,
  type MeetCreateRequest,
  type MeetEvent,
  type MeetPeerDto,
  type MeetRoomDto,
  type MeetSignal,
  type MeetState,
} from '@cashew/shared';
import { Errors } from '../../lib/errors.js';

/**
 * The meetings that are open right now (ADR-0038). Pure logic: no HTTP, no timers, no clock of its own (every method takes `now`), so it is tested to the
 * second. The routes (./routes.ts) turn an event stream into a `Sink` and call `sweep` on a timer.
 *
 * What it keeps, and for how long:
 *  - a meeting lives in memory only: the server restarting ends every meeting (the page says so); nothing about a meeting is written to the database;
 *  - nothing of the call itself passes through here: only who is in a meeting and the small handshake messages between two people;
 *  - the server decides who somebody IS (their name comes from their staff record, their id is a random token), never the page.
 */

/** Where the events of one person go: the open event stream. `close` ends it. */
export interface Sink {
  send(id: number, event: MeetEvent): void;
  close(): void;
}

interface Stored {
  seq: number;
  event: MeetEvent;
  bytes: number;
}
export interface Peer {
  readonly id: string;
  readonly staffId: string;
  /** The staff session the person joined with: when it ends, so does their place in the call. */
  readonly sessionId: string;
  readonly name: string;
  state: MeetState;
  readonly joinedAt: number;
  readonly room: Room;
  sink: Sink | null;
  /** When the stream went away (or the person joined without opening it yet). */
  detachedAt: number | null;
  everAttached: boolean;
  seq: number;
  outbox: Stored[];
  outboxBytes: number;
}
export interface Room {
  /** Internal and never shown to members: what the audit trail refers to. The code is the key to the door and stays out of logs. */
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly listed: boolean;
  readonly createdAt: number;
  readonly hostStaffId: string;
  readonly hostName: string;
  readonly peers: Map<string, Peer>;
  emptySince: number | null;
}
export interface Member {
  id: string;
  name: string;
  sessionId: string;
}

const OUTBOX_BYTES_MAX = 512 * 1024;
const iso = (ms: number) => new Date(ms).toISOString();

/** 16 characters, a random choice from 31 for each (`crypto.randomInt` has no modulo bias), written in four groups. */
export function newMeetCode(): string {
  let raw = '';
  for (let i = 0; i < 16; i++) raw += MEET_CODE_ALPHABET[randomInt(MEET_CODE_ALPHABET.length)];
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12)}`;
}

const gone = () => Errors.notFound('This meeting does not exist or has ended.');

export class MeetHub {
  private readonly rooms = new Map<string, Room>(); // by code
  private readonly peers = new Map<string, Peer>(); // by peer id

  // ── meetings ──────────────────────────────────────────────────────────────
  create(host: Member, input: MeetCreateRequest, now: number): Room {
    if (this.rooms.size >= MEET_LIMITS.maxRooms) throw Errors.conflict('Too many meetings are open right now. Try again in a few minutes.');
    const mine = [...this.rooms.values()].filter((r) => r.hostStaffId === host.id).length;
    if (mine >= MEET_LIMITS.maxRoomsPerMember) throw Errors.conflict('You already have the most meetings open at once. End one first.');
    let code = newMeetCode();
    while (this.rooms.has(code)) code = newMeetCode();
    const room: Room = {
      id: randomBytes(8).toString('hex'),
      code,
      title: input.title,
      listed: input.listed,
      createdAt: now,
      hostStaffId: host.id,
      hostName: host.name,
      peers: new Map(),
      emptySince: now,
    };
    this.rooms.set(code, room);
    return room;
  }

  /** The meetings every member of the team may see (the ones started as "listed"), newest first. */
  listed(): MeetRoomDto[] {
    return [...this.rooms.values()]
      .filter((r) => r.listed)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => this.dto(r));
  }

  dto(r: Room): MeetRoomDto {
    const names = [...r.peers.values()].map((p) => p.name);
    return {
      code: r.code,
      title: r.title,
      listed: r.listed,
      createdAt: iso(r.createdAt),
      host: r.hostName,
      participants: names.length,
      names,
      full: names.length >= MEET_LIMITS.maxParticipants,
    };
  }

  find(code: string): Room | null {
    return this.rooms.get(code) ?? null;
  }
  peer(id: string): Peer | null {
    return this.peers.get(id) ?? null;
  }
  /** A peer that belongs to this member (anybody else's id is "not found", the same answer as for one that never existed). */
  peerOf(id: string, staffId: string): Peer {
    const p = this.peers.get(id);
    if (!p || p.staffId !== staffId) throw gone();
    return p;
  }
  get size() {
    return { rooms: this.rooms.size, peers: this.peers.size };
  }

  // ── people ────────────────────────────────────────────────────────────────
  /** Takes a place in a meeting. A second tab of the same member takes over the first one's place (the first is told, and ends). */
  join(member: Member, code: string, now: number): { peer: Peer; others: Peer[] } {
    const room = this.rooms.get(code);
    if (!room) throw gone();
    for (const p of [...room.peers.values()]) if (p.staffId === member.id) this.remove(p, 'replaced', now);
    if (room.peers.size >= MEET_LIMITS.maxParticipants) throw Errors.conflict('This meeting is full.');
    const others = [...room.peers.values()];
    const peer: Peer = {
      id: randomBytes(16).toString('hex'),
      staffId: member.id,
      sessionId: member.sessionId,
      name: member.name,
      state: { audio: false, video: false, screen: false },
      joinedAt: now,
      room,
      sink: null,
      detachedAt: now,
      everAttached: false,
      seq: 0,
      outbox: [],
      outboxBytes: 0,
    };
    room.peers.set(peer.id, peer);
    room.emptySince = null;
    this.peers.set(peer.id, peer);
    for (const o of others) this.emit(o, { event: 'peer_joined', data: { peer: peerDto(peer) } });
    return { peer, others };
  }

  /**
   * Opens (or re-opens) the event stream of a person. Everything that happened since `lastEventId` (0 = since they joined) is sent first, in order, so a
   * stream that dropped and came back loses nothing. Returns what to call when the stream ends.
   */
  attach(peer: Peer, sink: Sink, lastEventId: number): (now: number) => void {
    peer.sink?.close(); // a stale stream of the same person is closed: there is one
    peer.sink = sink;
    peer.detachedAt = null;
    peer.everAttached = true;
    for (const s of peer.outbox) if (s.seq > lastEventId) sink.send(s.seq, s.event);
    return (now: number) => {
      if (peer.sink !== sink) return;
      peer.sink = null;
      peer.detachedAt = now;
    };
  }

  /** Passes handshake messages from one person to others of the same meeting. A message to somebody who is not there (any more) is dropped. */
  signal(peer: Peer, messages: Array<{ to: string; signal: MeetSignal }>): number {
    let delivered = 0;
    for (const m of messages) {
      const target = peer.room.peers.get(m.to);
      if (!target || target === peer) continue;
      this.emit(target, { event: 'signal', data: { from: peer.id, signal: m.signal } });
      delivered++;
    }
    return delivered;
  }

  setState(peer: Peer, state: MeetState): void {
    peer.state = state;
    for (const o of peer.room.peers.values()) if (o !== peer) this.emit(o, { event: 'peer_state', data: { peerId: peer.id, state } });
  }

  leave(peer: Peer, now: number): void {
    this.remove(peer, null, now);
  }

  /** The person who started a meeting ends it for everybody. */
  end(peer: Peer): void {
    if (peer.room.hostStaffId !== peer.staffId) throw Errors.forbidden('Only the person who started this meeting can end it.');
    this.closeRoom(peer.room, 'ended');
  }

  /** Takes everybody who joined with this session out of their meetings (the session ended, was revoked or went idle). */
  removeBySession(sessionId: string, reason: MeetCloseReason, now: number): number {
    let n = 0;
    for (const p of [...this.peers.values()])
      if (p.sessionId === sessionId) {
        this.remove(p, reason, now);
        n++;
      }
    return n;
  }

  /** Takes out of their meetings everybody whose staff session is no longer valid (`isLive` answers per session id). Returns how many people were removed. */
  async enforceSessions(isLive: (sessionId: string) => Promise<boolean>, now: number): Promise<number> {
    let n = 0;
    for (const id of new Set([...this.peers.values()].map((p) => p.sessionId)))
      if (!(await isLive(id))) n += this.removeBySession(id, 'session_ended', now);
    return n;
  }

  // ── time ──────────────────────────────────────────────────────────────────
  /** Housekeeping: people whose stream never opened or did not come back, meetings left empty, meetings past their last hour. */
  sweep(now: number): void {
    for (const p of [...this.peers.values()]) {
      if (p.sink || p.detachedAt === null) continue;
      const grace = p.everAttached ? MEET_LIMITS.reconnectGraceSeconds : MEET_LIMITS.unattachedGraceSeconds;
      if (now - p.detachedAt > grace * 1000) this.remove(p, null, now);
    }
    for (const r of [...this.rooms.values()]) {
      if (now - r.createdAt > MEET_LIMITS.roomMaxHours * 3_600_000) this.closeRoom(r, 'expired');
      else if (r.peers.size === 0) {
        r.emptySince ??= now;
        if (now - r.emptySince > MEET_LIMITS.emptyGraceSeconds * 1000) this.rooms.delete(r.code);
      }
    }
  }

  /** The server is stopping: everybody is told, every stream ends. */
  closeAll(): void {
    for (const r of [...this.rooms.values()]) this.closeRoom(r, 'server_stopping');
  }

  // ── internals ─────────────────────────────────────────────────────────────
  private emit(peer: Peer, event: MeetEvent): void {
    const seq = ++peer.seq;
    const bytes = JSON.stringify(event).length;
    peer.outbox.push({ seq, event, bytes });
    peer.outboxBytes += bytes;
    while (peer.outbox.length > MEET_LIMITS.outboxMax || peer.outboxBytes > OUTBOX_BYTES_MAX)
      peer.outboxBytes -= peer.outbox.shift()!.bytes;
    peer.sink?.send(seq, event);
  }

  /** `reason` null = a person who left or whose stream never came back: nobody needs to be told why. */
  private remove(peer: Peer, reason: MeetCloseReason | null, now: number): void {
    if (!this.peers.delete(peer.id)) return;
    const room = peer.room;
    room.peers.delete(peer.id);
    if (reason) this.emit(peer, { event: 'closed', data: { reason } });
    peer.sink?.close();
    peer.sink = null;
    for (const o of room.peers.values()) this.emit(o, { event: 'peer_left', data: { peerId: peer.id } });
    if (room.peers.size === 0) room.emptySince = now;
  }

  private closeRoom(room: Room, reason: MeetCloseReason): void {
    this.rooms.delete(room.code);
    for (const p of [...room.peers.values()]) {
      this.peers.delete(p.id);
      room.peers.delete(p.id);
      this.emit(p, { event: 'closed', data: { reason } });
      p.sink?.close();
      p.sink = null;
    }
  }
}

export const peerDto = (p: Peer): MeetPeerDto => ({ peerId: p.id, name: p.name, state: p.state });
