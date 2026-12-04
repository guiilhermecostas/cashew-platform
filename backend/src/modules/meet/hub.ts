import { randomBytes, randomInt } from 'node:crypto';
import {
  MEET_CAPS,
  MEET_CODE_ALPHABET,
  MEET_LIMITS,
  type MeetCap,
  type MeetChatMessage,
  type MeetCloseReason,
  type MeetCreateRequest,
  type MeetEvent,
  type MeetInvitationDto,
  type MeetKind,
  type MeetLocks,
  type MeetPeerDto,
  type MeetRoomDto,
  type MeetSignal,
  type MeetState,
} from '@cashew/shared';
import { AppError, Errors } from '../../lib/errors.js';

/**
 * The meetings that are open right now (ADR-0038, ADR-0039). Pure logic: no HTTP, no timers, no clock of its own (every method takes `now`), so it is tested to
 * the second. The routes (./routes.ts) turn an event stream into a `Sink` and call `sweep` on a timer.
 *
 * What it keeps, and for how long:
 *  - a meeting lives in memory only: the server restarting ends every meeting (the page says so); nothing about a meeting, its chat or its locks is written to
 *    the database;
 *  - nothing of the call itself passes through here: only who is in a meeting, the small handshake messages between two people, the chat and the locks;
 *  - files shared in the chat (ADR-0043) are kept by `./files.ts` on the disk, encrypted with a key that exists only here, in the room; the room forgets them
 *    (and `onRoomGone` deletes the bytes) the moment it ends, for whatever reason;
 *  - the server decides who somebody IS (their name comes from their record, their id is a random token, whether they may moderate is decided when they
 *    join), never the page.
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

/** Who is joining. `identity` is stable across tabs and reloads (`s:<staff id>` / `u:<user id>`): the locks and the "one place per person" rule hang from it. */
export interface Member {
  identity: string;
  name: string;
  /** The session the person joined with, and which table it lives in: when it ends, so does their place in the call. */
  sessionId: string;
  realm: 'staff' | 'merchant';
  kind: MeetKind;
  /** Holds full access to the console. Only a staff member can be one. */
  moderator: boolean;
  /** A platform user's id (guests): what invitations name. */
  userId?: string;
}

export interface Peer {
  readonly id: string;
  readonly identity: string;
  readonly sessionId: string;
  readonly realm: Member['realm'];
  readonly kind: MeetKind;
  readonly moderator: boolean;
  readonly userId: string | null;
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
  /** When this person wrote their latest messages (for the burst limit). */
  chatTimes: number[];
  /** When this person shared their latest files (for the burst limit). */
  fileTimes: number[];
}
/** A file shared in a meeting. The key is random, per file, and never leaves the process: after a restart the bytes on the disk cannot be read by anybody. */
export interface RoomFile {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly key: Buffer;
  readonly by: string;
  readonly at: number;
}
export interface Room {
  /** Internal and never shown to members: what the audit trail refers to. The code is the key to the door and stays out of logs. */
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly listed: boolean;
  readonly createdAt: number;
  readonly hostIdentity: string;
  readonly hostName: string;
  readonly peers: Map<string, Peer>;
  emptySince: number | null;
  /** Platform users let in: named ones, or everybody who is signed in. */
  readonly invitedUsers: Set<string>;
  inviteAll: boolean;
  /** What is locked for everybody, and for single people (by identity: leaving and coming back does not lift it). */
  readonly locksAll: Set<MeetCap>;
  readonly locksBy: Map<string, Set<MeetCap>>;
  readonly chat: MeetChatMessage[];
  chatSeq: number;
  /** Who besides the administrators may share files (by identity, like the locks: leaving and coming back keeps it). */
  readonly uploaders: Set<string>;
  /** Every file shared in this meeting, by id (also the ones that scrolled out of the latest 100 chat messages), and the bytes they hold. */
  readonly files: Map<string, RoomFile>;
  fileBytes: number;
}

const OUTBOX_BYTES_MAX = 512 * 1024;
const MAX_INVITED_USERS = 500;
const iso = (ms: number) => new Date(ms).toISOString();

/** 16 characters, a random choice from 31 for each (`crypto.randomInt` has no modulo bias), written in four groups. */
export function newMeetCode(): string {
  let raw = '';
  for (let i = 0; i < 16; i++) raw += MEET_CODE_ALPHABET[randomInt(MEET_CODE_ALPHABET.length)];
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12)}`;
}

const gone = () => Errors.notFound('This meeting does not exist or has ended.');
const MEDIA_CAPS = ['audio', 'video', 'screen'] as const;

export class MeetHub {
  private readonly rooms = new Map<string, Room>(); // by code
  private readonly peers = new Map<string, Peer>(); // by peer id
  /** Called once for every meeting that stops existing (ended, expired, empty for too long, server stopping): the place to delete what it kept elsewhere. */
  onRoomGone: ((room: Room) => void) | null = null;

  // ── meetings ──────────────────────────────────────────────────────────────
  create(host: Member, input: MeetCreateRequest, now: number): Room {
    if (host.kind !== 'staff') throw Errors.forbidden('Only a member of the team can start a meeting.');
    if (this.rooms.size >= MEET_LIMITS.maxRooms) throw Errors.conflict('Too many meetings are open right now. Try again in a few minutes.');
    const mine = [...this.rooms.values()].filter((r) => r.hostIdentity === host.identity).length;
    if (mine >= MEET_LIMITS.maxRoomsPerMember) throw Errors.conflict('You already have the most meetings open at once. End one first.');
    let code = newMeetCode();
    while (this.rooms.has(code)) code = newMeetCode();
    const room: Room = {
      id: randomBytes(8).toString('hex'),
      code,
      title: input.title,
      listed: input.listed,
      createdAt: now,
      hostIdentity: host.identity,
      hostName: host.name,
      peers: new Map(),
      emptySince: now,
      invitedUsers: new Set(),
      inviteAll: false,
      locksAll: new Set(),
      locksBy: new Map(),
      chat: [],
      chatSeq: 0,
      uploaders: new Set(),
      files: new Map(),
      fileBytes: 0,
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

  /** The meetings a platform user was invited to (by name, or because everybody was). */
  invitationsFor(userId: string): MeetInvitationDto[] {
    return [...this.rooms.values()]
      .filter((r) => r.inviteAll || r.invitedUsers.has(userId))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => ({ code: r.code, title: r.title, host: r.hostName, createdAt: iso(r.createdAt) }));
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
  /** A peer that belongs to this person (anybody else's id is "not found", the same answer as for one that never existed). */
  peerOf(id: string, identity: string): Peer {
    const p = this.peers.get(id);
    if (!p || p.identity !== identity) throw gone();
    return p;
  }
  get size() {
    return { rooms: this.rooms.size, peers: this.peers.size };
  }

  /** Staff may join any meeting they know; a guest only one they were invited to (named, or everybody). Anything else is the same "no such meeting". */
  private mayJoin(room: Room, m: Member): boolean {
    return m.kind === 'staff' || room.inviteAll || (!!m.userId && room.invitedUsers.has(m.userId));
  }

  // ── people ────────────────────────────────────────────────────────────────
  /** Takes a place in a meeting. A second tab of the same person takes over the first one's place (the first is told, and ends). */
  join(member: Member, code: string, now: number): { peer: Peer; others: Peer[] } {
    const room = this.rooms.get(code);
    if (!room || !this.mayJoin(room, member)) throw gone();
    for (const p of [...room.peers.values()]) if (p.identity === member.identity) this.remove(p, 'replaced', now);
    if (room.peers.size >= MEET_LIMITS.maxParticipants) throw Errors.conflict('This meeting is full.');
    const others = [...room.peers.values()];
    const peer: Peer = {
      id: randomBytes(16).toString('hex'),
      identity: member.identity,
      sessionId: member.sessionId,
      realm: member.realm,
      kind: member.kind,
      moderator: member.moderator && member.kind === 'staff',
      userId: member.userId ?? null,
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
      chatTimes: [],
      fileTimes: [],
    };
    room.peers.set(peer.id, peer);
    room.emptySince = null;
    this.peers.set(peer.id, peer);
    for (const o of others) this.emit(o, { event: 'peer_joined', data: { peer: peerDto(peer) } });
    // Somebody who was locked before and came back: the others learn which place is theirs now.
    if (room.locksBy.has(peer.identity)) this.emitLocks(room);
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

  /** What the others see of a person. A locked microphone, camera or screen is never shown as on, whatever the page says. Returns what was recorded. */
  setState(peer: Peer, state: MeetState): MeetState {
    const caps = this.capsOf(peer);
    const clamped: MeetState = {
      audio: state.audio && !caps.has('audio'),
      video: state.video && !caps.has('video'),
      screen: state.screen && !caps.has('screen'),
    };
    peer.state = clamped;
    this.emitState(peer);
    return clamped;
  }

  leave(peer: Peer, now: number): void {
    this.remove(peer, null, now);
  }

  /** Whoever started a meeting, or anybody with full access, ends it for everybody. */
  end(peer: Peer): void {
    if (!peer.moderator && peer.room.hostIdentity !== peer.identity)
      throw Errors.forbidden('Only the person who started this meeting, or an administrator, can end it.');
    this.closeRoom(peer.room, 'ended');
  }

  // ── what a person may do (locks) ───────────────────────────────────────────
  /** What is locked for this person right now: what is locked for all, plus what is locked for them. Moderators are never locked. */
  capsOf(peer: Peer): ReadonlySet<MeetCap> {
    if (peer.moderator) return new Set();
    const caps = new Set(peer.room.locksAll);
    for (const c of peer.room.locksBy.get(peer.identity) ?? []) caps.add(c);
    return caps;
  }

  locksOf(room: Room): MeetLocks {
    const peers: Record<string, MeetCap[]> = {};
    for (const p of room.peers.values()) {
      const own = room.locksBy.get(p.identity);
      if (!p.moderator && own && own.size) peers[p.id] = MEET_CAPS.filter((c) => own.has(c));
    }
    return { all: MEET_CAPS.filter((c) => room.locksAll.has(c)), peers };
  }

  /** A moderator locks or unlocks `caps` for everybody or for one person. Takes effect at once: what a locked person had on is turned off for everybody to see. */
  setLocks(actor: Peer, target: 'all' | string, caps: readonly MeetCap[], locked: boolean): void {
    if (!actor.moderator) throw Errors.forbidden('Only an administrator can lock or unlock the others.');
    const room = actor.room;
    if (target === 'all') {
      for (const c of caps) {
        if (locked) room.locksAll.add(c);
        else room.locksAll.delete(c);
      }
    } else {
      const who = room.peers.get(target);
      if (!who) throw Errors.notFound('That person is not in the meeting.');
      if (who.moderator) throw Errors.validation('An administrator cannot be locked.');
      const own = room.locksBy.get(who.identity) ?? new Set<MeetCap>();
      for (const c of caps) {
        if (locked) own.add(c);
        else own.delete(c);
      }
      if (own.size) room.locksBy.set(who.identity, own);
      else room.locksBy.delete(who.identity);
    }
    for (const p of room.peers.values()) {
      const held = this.capsOf(p);
      const next: MeetState = {
        audio: p.state.audio && !held.has('audio'),
        video: p.state.video && !held.has('video'),
        screen: p.state.screen && !held.has('screen'),
      };
      if (MEDIA_CAPS.some((c) => p.state[c] !== next[c])) {
        p.state = next;
        this.emitState(p);
      }
    }
    this.emitLocks(room);
  }

  // ── chat ──────────────────────────────────────────────────────────────────
  /** One line from one person, to everybody in the meeting (the sender included: everybody sees the same order). Kept in memory, the latest 100. */
  say(peer: Peer, text: string, now: number): MeetChatMessage {
    if (this.capsOf(peer).has('chat')) throw Errors.forbidden('The chat is locked for you. An administrator can unlock it.');
    peer.chatTimes = peer.chatTimes.filter((t) => now - t < MEET_LIMITS.chatBurstSeconds * 1000);
    if (peer.chatTimes.length >= MEET_LIMITS.chatBurst)
      throw new AppError('rate_limited', 'You are sending messages too fast. Wait a moment.', 429, undefined, {
        'retry-after': String(MEET_LIMITS.chatBurstSeconds),
      });
    peer.chatTimes.push(now);
    const room = peer.room;
    const message: MeetChatMessage = { id: ++room.chatSeq, from: peer.id, name: peer.name, text, at: iso(now), file: null };
    this.publish(room, message);
    return message;
  }

  private publish(room: Room, message: MeetChatMessage): void {
    room.chat.push(message);
    if (room.chat.length > MEET_LIMITS.chatHistory) room.chat.shift();
    for (const p of room.peers.values()) this.emit(p, { event: 'chat', data: { message } });
  }

  // ── files in the chat (ADR-0043) ──────────────────────────────────────────
  /** An administrator always may; anybody else only while an administrator allows them. A locked chat shares nothing (a file is a chat message). */
  mayShare(peer: Peer): boolean {
    return (peer.moderator || peer.room.uploaders.has(peer.identity)) && !this.capsOf(peer).has('chat');
  }

  /** An administrator lets one person share files, or stops them. Takes effect at once, and is shown to everybody. */
  setUploader(actor: Peer, targetId: string, allowed: boolean): void {
    if (!actor.moderator) throw Errors.forbidden('Only an administrator can allow others to share files.');
    const who = actor.room.peers.get(targetId);
    if (!who) throw Errors.notFound('That person is not in the meeting.');
    if (who.moderator) throw Errors.validation('An administrator can always share files.');
    const had = actor.room.uploaders.has(who.identity);
    if (allowed) actor.room.uploaders.add(who.identity);
    else actor.room.uploaders.delete(who.identity);
    if (had !== allowed)
      for (const p of actor.room.peers.values())
        this.emit(p, { event: 'peer_files', data: { peerId: who.id, canUpload: peerDto(who).canUpload } });
  }

  private checkRoomSpace(room: Room, size: number): void {
    if (room.files.size >= MEET_LIMITS.filesPerRoom) throw Errors.conflict('This meeting already has the most files it can hold.');
    if (room.fileBytes + size > MEET_LIMITS.fileBytesPerRoom) throw Errors.conflict('This meeting has no room left for more files.');
  }

  /**
   * Before the body of an upload is read: may this person share a file of about `size` bytes right now? Counts the attempt against their burst (so many
   * uploads started at once together never exceed it) and returns the claim, which `refundShare` gives back when the upload comes to nothing.
   */
  assertMayShare(peer: Peer, size: number, now: number): number {
    if (!this.mayShare(peer)) throw Errors.forbidden('You cannot share files in this meeting. An administrator can allow it.');
    this.checkRoomSpace(peer.room, size);
    peer.fileTimes = peer.fileTimes.filter((t) => now - t < MEET_LIMITS.fileBurstSeconds * 1000);
    if (peer.fileTimes.length >= MEET_LIMITS.fileBurst)
      throw new AppError('rate_limited', 'You are sharing files too fast. Wait a moment.', 429, undefined, {
        'retry-after': String(MEET_LIMITS.fileBurstSeconds),
      });
    peer.fileTimes.push(now);
    return now;
  }

  /** A file that was refused or failed does not count against the person's burst: choosing the wrong file three times must not lock them out for a minute. */
  refundShare(peer: Peer, claim: number): void {
    const i = peer.fileTimes.indexOf(claim);
    if (i >= 0) peer.fileTimes.splice(i, 1);
  }

  /** After the file was stored: the permission and the room's room are checked again (they may have changed during the upload), then it goes to the chat. */
  addFile(peer: Peer, file: { id: string; name: string; size: number; key: Buffer }, now: number): MeetChatMessage {
    if (!this.peers.has(peer.id)) throw gone();
    if (!this.mayShare(peer)) throw Errors.forbidden('You cannot share files in this meeting. An administrator can allow it.');
    const room = peer.room;
    this.checkRoomSpace(room, file.size);
    room.files.set(file.id, { id: file.id, name: file.name, size: file.size, key: file.key, by: peer.identity, at: now });
    room.fileBytes += file.size;
    const message: MeetChatMessage = {
      id: ++room.chatSeq,
      from: peer.id,
      name: peer.name,
      text: '',
      at: iso(now),
      file: { id: file.id, name: file.name, size: file.size },
    };
    this.publish(room, message);
    return message;
  }

  /** A file of THIS meeting. Any other id (another meeting's, a made-up one) is the same "not found". */
  fileOf(room: Room, id: string): RoomFile {
    const f = room.files.get(id);
    if (!f) throw Errors.notFound('This file does not exist or the meeting has ended.');
    return f;
  }

  // ── invitations ───────────────────────────────────────────────────────────
  /** A moderator lets platform users in: named ones, or everybody who is signed in. Returns the people newly named (the ones to tell). */
  invite(actor: Peer, spec: { all: true } | { userIds: string[] }): { all: boolean; added: string[] } {
    if (!actor.moderator || actor.kind !== 'staff') throw Errors.forbidden('Only an administrator can invite people.');
    const room = actor.room;
    if ('all' in spec) {
      room.inviteAll = true;
      return { all: true, added: [] };
    }
    const added = spec.userIds.filter((u) => !room.invitedUsers.has(u));
    if (room.invitedUsers.size + added.length > MAX_INVITED_USERS)
      throw Errors.conflict('This meeting has the most invitations it can have.');
    for (const u of added) room.invitedUsers.add(u);
    return { all: false, added };
  }

  /** Takes everybody who joined with this session out of their meetings (the session ended, was revoked or went idle). */
  removeBySession(realm: Member['realm'], sessionId: string, reason: MeetCloseReason, now: number): number {
    let n = 0;
    for (const p of [...this.peers.values()])
      if (p.realm === realm && p.sessionId === sessionId) {
        this.remove(p, reason, now);
        n++;
      }
    return n;
  }

  /** Takes out of their meetings everybody whose session is no longer valid (`isLive` answers per realm and session id). Returns how many people were removed. */
  async enforceSessions(isLive: (realm: Member['realm'], sessionId: string) => Promise<boolean>, now: number): Promise<number> {
    let n = 0;
    const seen = new Map<string, [Member['realm'], string]>();
    for (const p of this.peers.values()) seen.set(`${p.realm}:${p.sessionId}`, [p.realm, p.sessionId]);
    for (const [realm, id] of seen.values()) if (!(await isLive(realm, id))) n += this.removeBySession(realm, id, 'session_ended', now);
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
        if (now - r.emptySince > MEET_LIMITS.emptyGraceSeconds * 1000) this.forget(r);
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

  private emitState(peer: Peer): void {
    for (const o of peer.room.peers.values()) this.emit(o, { event: 'peer_state', data: { peerId: peer.id, state: peer.state } });
  }

  private emitLocks(room: Room): void {
    const locks = this.locksOf(room);
    for (const p of room.peers.values()) this.emit(p, { event: 'locks', data: { locks } });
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

  /** The meeting stops existing: what it kept elsewhere (its files) is deleted by whoever asked to know. */
  private forget(room: Room): void {
    if (!this.rooms.delete(room.code)) return;
    try {
      this.onRoomGone?.(room);
    } catch {
      /* a failure to clean up never stops the meeting from ending */
    }
  }

  private closeRoom(room: Room, reason: MeetCloseReason): void {
    this.forget(room);
    for (const p of [...room.peers.values()]) {
      this.peers.delete(p.id);
      room.peers.delete(p.id);
      this.emit(p, { event: 'closed', data: { reason } });
      p.sink?.close();
      p.sink = null;
    }
  }
}

export const peerDto = (p: Peer): MeetPeerDto => ({
  peerId: p.id,
  name: p.name,
  kind: p.kind,
  moderator: p.moderator,
  canUpload: p.moderator || p.room.uploaders.has(p.identity),
  state: p.state,
});
