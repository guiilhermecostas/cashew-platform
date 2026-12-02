import { describe, expect, it } from 'vitest';
import { MEET_CODE_PATTERN, MEET_LIMITS, type MeetEvent } from '@cashew/shared';
import { AppError } from '../src/lib/errors.js';
import { MeetHub, newMeetCode, type Member, type Sink } from '../src/modules/meet/hub.js';

/** The meetings' logic, with the clock in the test's hands: who may be where, what is passed on, and what is cleaned up and when. */
const T0 = 1_700_000_000_000;
const SEC = 1000;
let n = 0;
const member = (name = `Member ${++n}`): Member => ({
  id: `stf_${name.replace(/\s/g, '')}`,
  name,
  sessionId: `ses_${name.replace(/\s/g, '')}`,
});
const open = (hub: MeetHub, host: Member, over: { title?: string; listed?: boolean } = {}) =>
  hub.create(host, { title: over.title ?? '', listed: over.listed ?? false }, T0);

/** A sink that remembers what it was sent. */
const sink = () => {
  const got: Array<{ id: number; event: MeetEvent }> = [];
  let closed = 0;
  const s: Sink = { send: (id, event) => void got.push({ id, event }), close: () => void closed++ };
  return { s, got, closes: () => closed, names: () => got.map((g) => g.event.event) };
};
const failsWith = (fn: () => unknown, status: number) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).status).toBe(status);
    return;
  }
  throw new Error('expected a failure');
};
const offer = { kind: 'description' as const, type: 'offer' as const, sdp: 'v=0' };

describe('the code of a meeting', () => {
  it('has the shape the contract says, from a big enough alphabet, and never repeats', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const c = newMeetCode();
      expect(c).toMatch(MEET_CODE_PATTERN);
      seen.add(c);
    }
    expect(seen.size).toBe(2000);
  });
});

describe('starting meetings', () => {
  it('keeps the meeting private unless it is listed, and lists newest first', () => {
    const hub = new MeetHub();
    const a = member('Ana');
    const priv = open(hub, a);
    const open1 = hub.create(a, { title: 'Daily', listed: true }, T0);
    const open2 = hub.create(member('Bia'), { title: 'Review', listed: true }, T0 + 1);
    expect(hub.listed().map((r) => r.title)).toEqual(['Review', 'Daily']);
    expect(hub.listed().some((r) => r.code === priv.code)).toBe(false);
    expect(open1.code).not.toBe(open2.code);
  });

  it('limits how many meetings one member and the whole server can have open', () => {
    const hub = new MeetHub();
    const a = member('Ana');
    for (let i = 0; i < MEET_LIMITS.maxRoomsPerMember; i++) open(hub, a);
    failsWith(() => open(hub, a), 409);
    const other = new MeetHub();
    for (let i = 0; i < MEET_LIMITS.maxRooms; i++) open(other, member(`P${i}`));
    failsWith(() => open(other, member('Late')), 409);
  });
});

describe('taking a place', () => {
  it('an unknown code is "not found", the same answer as for a meeting that has ended', () => {
    const hub = new MeetHub();
    failsWith(() => hub.join(member(), 'aaaa-aaaa-aaaa-aaaa', T0), 404);
    const room = open(hub, member('Ana'));
    hub.end(hub.join(member('Ana'), room.code, T0).peer);
    failsWith(() => hub.join(member('Bia'), room.code, T0), 404);
  });

  it('tells the people already there who arrived, and the newcomer who was there', () => {
    const hub = new MeetHub();
    const ana = member('Ana');
    const room = open(hub, ana);
    const first = hub.join(ana, room.code, T0);
    expect(first.others).toHaveLength(0);
    const a = sink();
    hub.attach(first.peer, a.s, 0);
    const second = hub.join(member('Bia'), room.code, T0 + 1);
    expect(second.others.map((p) => p.name)).toEqual(['Ana']);
    expect(a.names()).toEqual(['peer_joined']);
    expect(hub.dto(room).names).toEqual(['Ana', 'Bia']);
  });

  it('refuses the seventh person, and leaves the meeting as it was', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    for (let i = 0; i < MEET_LIMITS.maxParticipants; i++) hub.join(member(`P${i}`), room.code, T0);
    expect(hub.dto(room).full).toBe(true);
    failsWith(() => hub.join(member('Extra'), room.code, T0), 409);
    expect(hub.dto(room).participants).toBe(MEET_LIMITS.maxParticipants);
  });

  it('a second tab of the same member takes over the first one, which is told and closed', () => {
    const hub = new MeetHub();
    const ana = member('Ana');
    const room = open(hub, ana);
    const old = hub.join(ana, room.code, T0).peer;
    const s = sink();
    hub.attach(old, s.s, 0);
    const fresh = hub.join(ana, room.code, T0 + 5).peer;
    expect(fresh.id).not.toBe(old.id);
    expect(s.got.at(-1)?.event).toEqual({ event: 'closed', data: { reason: 'replaced' } });
    expect(s.closes()).toBe(1);
    expect(hub.peer(old.id)).toBeNull();
    expect(hub.dto(room).participants).toBe(1);
  });

  it("another member cannot use somebody else's place", () => {
    const hub = new MeetHub();
    const ana = member('Ana');
    const room = open(hub, ana);
    const p = hub.join(ana, room.code, T0).peer;
    expect(hub.peerOf(p.id, ana.id)).toBe(p);
    failsWith(() => hub.peerOf(p.id, member('Eve').id), 404);
    failsWith(() => hub.peerOf('f'.repeat(32), ana.id), 404);
  });
});

describe('passing the handshake on', () => {
  it('delivers only to the person it is for, stamped with who sent it (never what the sender wrote)', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const [a, b, c] = ['Ana', 'Bia', 'Caio'].map((nm) => hub.join(member(nm), room.code, T0).peer);
    const sa = sink();
    const sb = sink();
    const sc = sink();
    hub.attach(a!, sa.s, 0);
    hub.attach(b!, sb.s, 0);
    hub.attach(c!, sc.s, 0);
    sa.got.length = sb.got.length = sc.got.length = 0;
    expect(hub.signal(a!, [{ to: b!.id, signal: offer }])).toBe(1);
    expect(sb.got.map((g) => g.event)).toEqual([{ event: 'signal', data: { from: a!.id, signal: offer } }]);
    expect(sa.got).toHaveLength(0);
    expect(sc.got).toHaveLength(0);
  });

  it('never crosses into another meeting, never loops back to the sender and ignores people who left', () => {
    const hub = new MeetHub();
    const r1 = open(hub, member('H1'));
    const r2 = open(hub, member('H2'));
    const a = hub.join(member('Ana'), r1.code, T0).peer;
    const x = hub.join(member('Xavier'), r2.code, T0).peer;
    const sx = sink();
    hub.attach(x, sx.s, 0);
    expect(hub.signal(a, [{ to: x.id, signal: offer }])).toBe(0);
    expect(hub.signal(a, [{ to: a.id, signal: offer }])).toBe(0);
    const b = hub.join(member('Bia'), r1.code, T0).peer;
    hub.leave(b, T0);
    expect(hub.signal(a, [{ to: b.id, signal: offer }])).toBe(0);
    expect(sx.got).toHaveLength(0);
  });

  it('tells the others when the microphone, the camera or the screen changes', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const a = hub.join(member('Ana'), room.code, T0).peer;
    const b = hub.join(member('Bia'), room.code, T0).peer;
    const sa = sink();
    hub.attach(a, sa.s, 0);
    sa.got.length = 0;
    hub.setState(b, { audio: true, video: false, screen: true });
    expect(sa.got[0]?.event).toEqual({ event: 'peer_state', data: { peerId: b.id, state: { audio: true, video: false, screen: true } } });
    expect(hub.dto(room).participants).toBe(2);
  });
});

describe('a stream that drops and comes back', () => {
  it('gets everything it missed, in order, once', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const a = hub.join(member('Ana'), room.code, T0).peer;
    const first = sink();
    const detach = hub.attach(a, first.s, 0);
    const b = hub.join(member('Bia'), room.code, T0).peer;
    hub.signal(b, [{ to: a.id, signal: offer }]);
    expect(first.got.map((g) => g.id)).toEqual([1, 2]);
    detach(T0 + SEC); // the connection dropped; the browser saw event 1 only
    hub.setState(b, { audio: true, video: true, screen: false });
    const again = sink();
    hub.attach(a, again.s, 1);
    expect(again.got.map((g) => [g.id, g.event.event])).toEqual([
      [2, 'signal'],
      [3, 'peer_state'],
    ]);
  });

  it('sends everything since joining to a stream that opens for the first time', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const a = hub.join(member('Ana'), room.code, T0).peer;
    hub.join(member('Bia'), room.code, T0); // arrives before Ana's stream is open
    const s = sink();
    hub.attach(a, s.s, 0);
    expect(s.names()).toEqual(['peer_joined']);
  });

  it('a newer stream for the same place closes the older one', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const a = hub.join(member('Ana'), room.code, T0).peer;
    const s1 = sink();
    const s2 = sink();
    const detach1 = hub.attach(a, s1.s, 0);
    hub.attach(a, s2.s, 0);
    expect(s1.closes()).toBe(1);
    detach1(T0 + SEC); // the old one ending later must not unplug the new one
    hub.setState(a, { audio: true, video: false, screen: false });
    hub.setState(hub.join(member('Bia'), room.code, T0).peer, { audio: true, video: false, screen: false });
    expect(s2.names()).toContain('peer_state');
  });

  it('keeps no more than the limit for somebody who is not connected', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const a = hub.join(member('Ana'), room.code, T0).peer;
    const b = hub.join(member('Bia'), room.code, T0).peer;
    for (let i = 0; i < MEET_LIMITS.outboxMax + 50; i++) hub.signal(b, [{ to: a.id, signal: offer }]);
    expect(a.outbox.length).toBe(MEET_LIMITS.outboxMax);
    const big = { kind: 'description' as const, type: 'offer' as const, sdp: 'x'.repeat(MEET_LIMITS.sdpMax) };
    for (let i = 0; i < 40; i++) hub.signal(b, [{ to: a.id, signal: big }]);
    expect(a.outboxBytes).toBeLessThanOrEqual(512 * 1024);
  });
});

describe('leaving, ending and housekeeping', () => {
  it('leaving tells the others and an empty meeting is closed after a short wait (a reload comes back to it)', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const a = hub.join(member('Ana'), room.code, T0).peer;
    const b = hub.join(member('Bia'), room.code, T0).peer;
    const sa = sink();
    hub.attach(a, sa.s, 0);
    sa.got.length = 0;
    hub.leave(b, T0 + SEC);
    expect(sa.got[0]?.event).toEqual({ event: 'peer_left', data: { peerId: b.id } });
    hub.leave(a, T0 + 2 * SEC);
    hub.sweep(T0 + 60 * SEC);
    expect(hub.find(room.code)).not.toBeNull(); // still there: nobody is, but it was only a minute
    expect(() => hub.join(member('Ana'), room.code, T0 + 61 * SEC)).not.toThrow();
    const later = T0 + 61 * SEC;
    hub.leave(hub.join(member('Cris'), room.code, later).peer, later);
    hub.leave([...room.peers.values()][0]!, later);
    hub.sweep(later + (MEET_LIMITS.emptyGraceSeconds + 1) * SEC);
    expect(hub.find(room.code)).toBeNull();
  });

  it('a meeting that nobody ever joins is closed too', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    hub.sweep(T0 + (MEET_LIMITS.emptyGraceSeconds - 1) * SEC);
    expect(hub.find(room.code)).not.toBeNull();
    hub.sweep(T0 + (MEET_LIMITS.emptyGraceSeconds + 1) * SEC);
    expect(hub.find(room.code)).toBeNull();
  });

  it('only whoever started a meeting can end it, and then everybody is told and sent away', () => {
    const hub = new MeetHub();
    const ana = member('Ana');
    const room = open(hub, ana);
    const a = hub.join(ana, room.code, T0).peer;
    const b = hub.join(member('Bia'), room.code, T0).peer;
    const sb = sink();
    hub.attach(b, sb.s, 0);
    failsWith(() => hub.end(b), 403);
    expect(hub.find(room.code)).not.toBeNull();
    hub.end(a);
    expect(sb.got.at(-1)?.event).toEqual({ event: 'closed', data: { reason: 'ended' } });
    expect(sb.closes()).toBe(1);
    expect(hub.find(room.code)).toBeNull();
    expect(hub.size).toEqual({ rooms: 0, peers: 0 });
  });

  it('removes a person whose stream never opened, and one whose stream did not come back, each after its own wait', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const never = hub.join(member('Ana'), room.code, T0).peer;
    const dropped = hub.join(member('Bia'), room.code, T0).peer;
    const detach = hub.attach(dropped, sink().s, 0);
    detach(T0);
    hub.sweep(T0 + (MEET_LIMITS.reconnectGraceSeconds - 1) * SEC);
    expect(hub.peer(dropped.id)).not.toBeNull();
    hub.sweep(T0 + (MEET_LIMITS.reconnectGraceSeconds + 1) * SEC);
    expect(hub.peer(dropped.id)).toBeNull();
    expect(hub.peer(never.id)).not.toBeNull(); // the first one has longer
    hub.sweep(T0 + (MEET_LIMITS.unattachedGraceSeconds + 1) * SEC);
    expect(hub.peer(never.id)).toBeNull();
  });

  it('does not remove somebody whose stream is open, however long the call', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const a = hub.join(member('Ana'), room.code, T0).peer;
    hub.attach(a, sink().s, 0);
    hub.sweep(T0 + 3 * 3600 * 1000);
    expect(hub.peer(a.id)).not.toBeNull();
  });

  it('closes a meeting after its last hour, whoever is in it', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const a = hub.join(member('Ana'), room.code, T0).peer;
    const s = sink();
    hub.attach(a, s.s, 0);
    hub.sweep(T0 + MEET_LIMITS.roomMaxHours * 3_600_000 - SEC);
    expect(hub.find(room.code)).not.toBeNull();
    hub.sweep(T0 + MEET_LIMITS.roomMaxHours * 3_600_000 + SEC);
    expect(hub.find(room.code)).toBeNull();
    expect(s.got.at(-1)?.event).toEqual({ event: 'closed', data: { reason: 'expired' } });
  });

  it('takes out of their meetings the people whose session ended, and nobody else', async () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const ana = member('Ana');
    const bia = member('Bia');
    const a = hub.join(ana, room.code, T0).peer;
    const b = hub.join(bia, room.code, T0).peer;
    const sa = sink();
    hub.attach(a, sa.s, 0);
    const removed = await hub.enforceSessions(async (id) => id !== ana.sessionId, T0 + SEC);
    expect(removed).toBe(1);
    expect(hub.peer(a.id)).toBeNull();
    expect(hub.peer(b.id)).not.toBeNull();
    expect(sa.got.at(-1)?.event).toEqual({ event: 'closed', data: { reason: 'session_ended' } });
  });

  it('closing the server ends every stream with the reason', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Host'));
    const s = sink();
    hub.attach(hub.join(member('Ana'), room.code, T0).peer, s.s, 0);
    hub.closeAll();
    expect(s.got.at(-1)?.event).toEqual({ event: 'closed', data: { reason: 'server_stopping' } });
    expect(s.closes()).toBe(1);
    expect(hub.size).toEqual({ rooms: 0, peers: 0 });
  });
});
