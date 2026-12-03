import { describe, expect, it } from 'vitest';
import { MEET_CODE_PATTERN, MEET_LIMITS, type MeetEvent } from '@cashew/shared';
import { AppError } from '../src/lib/errors.js';
import { MeetHub, newMeetCode, type Member, type Sink } from '../src/modules/meet/hub.js';

/** The meetings' logic, with the clock in the test's hands: who may be where, what is passed on, and what is cleaned up and when. */
const T0 = 1_700_000_000_000;
const SEC = 1000;
let n = 0;
const slug = (name: string) => name.replace(/\s/g, '');
/** A member of the console (never a moderator unless asked), or - with `kind: 'guest'` - a platform user. */
const member = (name = `Member ${++n}`, over: Partial<Member> = {}): Member => ({
  identity: `s:stf_${slug(name)}`,
  name,
  sessionId: `ses_${slug(name)}`,
  realm: 'staff',
  kind: 'staff',
  moderator: false,
  ...over,
});
const admin = (name: string) => member(name, { moderator: true });
const guest = (name: string) =>
  member(name, {
    identity: `u:usr_${slug(name)}`,
    realm: 'merchant',
    kind: 'guest',
    userId: `usr_${slug(name)}`,
    sessionId: `gses_${slug(name)}`,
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
    expect(hub.peerOf(p.id, ana.identity)).toBe(p);
    failsWith(() => hub.peerOf(p.id, member('Eve').identity), 404);
    failsWith(() => hub.peerOf('f'.repeat(32), ana.identity), 404);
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
    const removed = await hub.enforceSessions(async (realm, id) => !(realm === 'staff' && id === ana.sessionId), T0 + SEC);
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

/** ADR-0039: platform users invited to a meeting, what a moderator can lock, the chat, and who may end it. */
const allEvents = (s: ReturnType<typeof sink>, name: MeetEvent['event']) => s.got.filter((g) => g.event.event === name).map((g) => g.event);
const withStream = (hub: MeetHub, m: Member, room: { code: string }, at = T0) => {
  const { peer } = hub.join(m, room.code, at);
  const s = sink();
  hub.attach(peer, s.s, 0);
  return { peer, s };
};

describe('guests (platform users invited to a meeting)', () => {
  it('only a member of the team can start a meeting', () => {
    failsWith(() => open(new MeetHub(), guest('Gui')), 403);
  });

  it('a guest cannot join a meeting they were not invited to: the same "no such meeting" as for a wrong code', () => {
    const hub = new MeetHub();
    const room = open(hub, admin('Ana'));
    failsWith(() => hub.join(guest('Gui'), room.code, T0), 404);
    expect(hub.size.peers).toBe(0);
  });

  it('a named guest can join; another guest still cannot; staff need no invitation', () => {
    const hub = new MeetHub();
    const room = open(hub, admin('Ana'));
    const host = hub.join(admin('Ana'), room.code, T0).peer;
    hub.invite(host, { userIds: ['usr_Gui'] });
    const g = hub.join(guest('Gui'), room.code, T0).peer;
    expect(g).toMatchObject({ kind: 'guest', moderator: false });
    failsWith(() => hub.join(guest('Eve'), room.code, T0), 404);
    expect(() => hub.join(member('Bia'), room.code, T0)).not.toThrow();
  });

  it('"everybody" lets any signed-in platform user in, from then on', () => {
    const hub = new MeetHub();
    const room = open(hub, admin('Ana'));
    const host = hub.join(admin('Ana'), room.code, T0).peer;
    failsWith(() => hub.join(guest('Eve'), room.code, T0), 404);
    expect(hub.invite(host, { all: true })).toEqual({ all: true, added: [] });
    expect(() => hub.join(guest('Eve'), room.code, T0)).not.toThrow();
  });

  it('only an administrator can invite, and only newly named people are reported (to be told once)', () => {
    const hub = new MeetHub();
    const room = open(hub, admin('Ana'));
    const host = hub.join(admin('Ana'), room.code, T0).peer;
    const plain = hub.join(member('Bia'), room.code, T0).peer;
    failsWith(() => hub.invite(plain, { userIds: ['usr_x'] }), 403);
    expect(hub.invite(host, { userIds: ['usr_a', 'usr_b'] }).added).toEqual(['usr_a', 'usr_b']);
    expect(hub.invite(host, { userIds: ['usr_b', 'usr_c'] }).added).toEqual(['usr_c']);
  });

  it('a guest is never a moderator, even if the page claims it, and cannot invite', () => {
    const hub = new MeetHub();
    const room = open(hub, admin('Ana'));
    const host = hub.join(admin('Ana'), room.code, T0).peer;
    hub.invite(host, { all: true });
    const g = hub.join({ ...guest('Gui'), moderator: true }, room.code, T0).peer;
    expect(g.moderator).toBe(false);
    failsWith(() => hub.invite(g, { all: true }), 403);
    failsWith(() => hub.setLocks(g, 'all', ['audio'], true), 403);
  });

  it('lists to a user the meetings they were invited to, and nothing else', () => {
    const hub = new MeetHub();
    const a = open(hub, admin('Ana'), { title: 'Named' });
    const b = open(hub, admin('Bia'), { title: 'Everybody' });
    open(hub, admin('Caio'), { title: 'Private' });
    hub.invite(hub.join(admin('Ana'), a.code, T0).peer, { userIds: ['usr_Gui'] });
    hub.invite(hub.join(admin('Bia'), b.code, T0).peer, { all: true });
    expect(
      hub
        .invitationsFor('usr_Gui')
        .map((r) => r.title)
        .sort(),
    ).toEqual(['Everybody', 'Named']);
    expect(hub.invitationsFor('usr_Other').map((r) => r.title)).toEqual(['Everybody']);
  });

  it('a session of the platform and one of the console are not mixed up when they share an id', async () => {
    const hub = new MeetHub();
    const room = open(hub, admin('Ana'));
    const host = hub.join(admin('Ana'), room.code, T0).peer;
    hub.invite(host, { all: true });
    const g = hub.join({ ...guest('Gui'), sessionId: host.sessionId }, room.code, T0).peer;
    const removed = hub.removeBySession('merchant', host.sessionId, 'session_ended', T0);
    expect(removed).toBe(1);
    expect(hub.peer(g.id)).toBeNull();
    expect(hub.peer(host.id)).not.toBeNull();
  });
});

describe('locks (a moderator takes away the microphone, the camera, the screen or the chat)', () => {
  const setup = () => {
    const hub = new MeetHub();
    const room = open(hub, admin('Ana'));
    const mod = withStream(hub, admin('Ana'), room);
    hub.invite(mod.peer, { all: true });
    const bia = withStream(hub, member('Bia'), room);
    const gui = withStream(hub, guest('Gui'), room);
    return { hub, room, mod, bia, gui };
  };

  it('only a moderator can lock, and a locked person cannot lift it', () => {
    const { hub, bia, gui } = setup();
    failsWith(() => hub.setLocks(bia.peer, 'all', ['audio'], true), 403);
    failsWith(() => hub.setLocks(gui.peer, gui.peer.id, ['audio'], false), 403);
  });

  it('locking everybody turns off what was on, tells all, and a moderator is never locked', () => {
    const { hub, mod, bia, gui } = setup();
    hub.setState(bia.peer, { audio: true, video: true, screen: false });
    hub.setState(mod.peer, { audio: true, video: true, screen: false });
    hub.setLocks(mod.peer, 'all', ['audio', 'video'], true);
    expect(bia.peer.state).toEqual({ audio: false, video: false, screen: false });
    expect(mod.peer.state).toEqual({ audio: true, video: true, screen: false });
    expect(hub.capsOf(gui.peer)).toEqual(new Set(['audio', 'video']));
    expect(hub.capsOf(mod.peer).size).toBe(0);
    const last = allEvents(gui.s, 'locks').at(-1) as Extract<MeetEvent, { event: 'locks' }>;
    expect(last.data.locks).toEqual({ all: ['audio', 'video'], peers: {} });
    expect(allEvents(gui.s, 'peer_state').some((e) => (e as { data: { peerId: string } }).data.peerId === bia.peer.id)).toBe(true);
  });

  it('a locked microphone, camera or screen is never shown as on, whatever the page asks', () => {
    const { hub, mod, bia } = setup();
    hub.setLocks(mod.peer, 'all', ['audio', 'screen'], true);
    expect(hub.setState(bia.peer, { audio: true, video: true, screen: true })).toEqual({ audio: false, video: true, screen: false });
    expect(bia.peer.state.audio).toBe(false);
  });

  it("locks one person only, and unlocking is the moderator's alone", () => {
    const { hub, mod, bia, gui } = setup();
    hub.setLocks(mod.peer, bia.peer.id, ['audio', 'chat'], true);
    expect(hub.capsOf(bia.peer)).toEqual(new Set(['audio', 'chat']));
    expect(hub.capsOf(gui.peer).size).toBe(0);
    const msg = allEvents(bia.s, 'locks').at(-1) as Extract<MeetEvent, { event: 'locks' }>;
    expect(msg.data.locks.peers[bia.peer.id]).toEqual(['audio', 'chat']);
    hub.setLocks(mod.peer, bia.peer.id, ['audio', 'chat'], false);
    expect(hub.capsOf(bia.peer).size).toBe(0);
    expect((allEvents(bia.s, 'locks').at(-1) as Extract<MeetEvent, { event: 'locks' }>).data.locks.peers).toEqual({});
  });

  it('a lock on a person survives leaving and coming back (it hangs on who they are, not on the tab)', () => {
    const { hub, room, mod, bia } = setup();
    hub.setLocks(mod.peer, bia.peer.id, ['video'], true);
    hub.leave(bia.peer, T0 + SEC);
    const again = hub.join(member('Bia'), room.code, T0 + 2 * SEC).peer;
    expect(hub.capsOf(again)).toEqual(new Set(['video']));
    expect(hub.locksOf(room).peers[again.id]).toEqual(['video']);
    expect(hub.setState(again, { audio: true, video: true, screen: false })).toEqual({ audio: true, video: false, screen: false });
  });

  it('a lock for everybody also holds for people who arrive later, until a moderator lifts it', () => {
    const { hub, room, mod } = setup();
    hub.setLocks(mod.peer, 'all', ['audio'], true);
    const late = hub.join(guest('Late'), room.code, T0 + SEC).peer;
    expect(hub.capsOf(late)).toEqual(new Set(['audio']));
    hub.setLocks(mod.peer, 'all', ['audio'], false);
    expect(hub.capsOf(late).size).toBe(0);
  });

  it('refuses to lock a moderator or somebody who is not in the meeting', () => {
    const { hub, mod, room } = setup();
    const other = withStream(hub, admin('Other'), room);
    failsWith(() => hub.setLocks(mod.peer, other.peer.id, ['audio'], true), 400);
    failsWith(() => hub.setLocks(mod.peer, 'f'.repeat(32), ['audio'], true), 404);
  });
});

describe('chat', () => {
  const setup = () => {
    const hub = new MeetHub();
    const room = open(hub, admin('Ana'));
    const mod = withStream(hub, admin('Ana'), room);
    hub.invite(mod.peer, { all: true });
    const gui = withStream(hub, guest('Gui'), room);
    return { hub, room, mod, gui };
  };

  it('goes to everybody in the meeting, the sender included, in one order, stamped by the server', () => {
    const { hub, mod, gui } = setup();
    hub.say(gui.peer, 'hello', T0);
    hub.say(mod.peer, 'hi Gui', T0 + SEC);
    for (const s of [mod.s, gui.s]) {
      const msgs = allEvents(s, 'chat').map((e) => (e as Extract<MeetEvent, { event: 'chat' }>).data.message);
      expect(msgs.map((m) => [m.id, m.name, m.text])).toEqual([
        [1, 'Gui', 'hello'],
        [2, 'Ana', 'hi Gui'],
      ]);
      expect(msgs[0]!.from).toBe(gui.peer.id);
    }
  });

  it('never reaches another meeting, and a newcomer reads the latest messages only', () => {
    const { hub, room, mod } = setup();
    const other = open(hub, admin('Bia'));
    const o = withStream(hub, admin('Bia'), other);
    for (let i = 0; i < MEET_LIMITS.chatHistory + 20; i++) hub.say(mod.peer, `m${i}`, T0 + i * 10 * SEC);
    expect(allEvents(o.s, 'chat')).toHaveLength(0);
    expect(room.chat).toHaveLength(MEET_LIMITS.chatHistory);
    expect(room.chat[0]!.text).toBe('m20');
    expect(room.chat.at(-1)!.text).toBe(`m${MEET_LIMITS.chatHistory + 19}`);
  });

  it('a locked person cannot write, and can again when a moderator unlocks', () => {
    const { hub, mod, gui } = setup();
    hub.setLocks(mod.peer, gui.peer.id, ['chat'], true);
    failsWith(() => hub.say(gui.peer, 'hi', T0), 403);
    hub.setLocks(mod.peer, 'all', ['chat'], true);
    failsWith(() => hub.say(gui.peer, 'hi', T0), 403);
    expect(() => hub.say(mod.peer, 'moderators are never locked', T0)).not.toThrow();
    hub.setLocks(mod.peer, 'all', ['chat'], false);
    failsWith(() => hub.say(gui.peer, 'hi', T0), 403); // still locked as a person
    hub.setLocks(mod.peer, gui.peer.id, ['chat'], false);
    expect(() => hub.say(gui.peer, 'hi', T0)).not.toThrow();
  });

  it('limits a burst, and lets the person write again a few seconds later', () => {
    const { hub, gui } = setup();
    for (let i = 0; i < MEET_LIMITS.chatBurst; i++) hub.say(gui.peer, `x${i}`, T0 + i);
    failsWith(() => hub.say(gui.peer, 'too many', T0 + 100), 429);
    expect(() => hub.say(gui.peer, 'later', T0 + (MEET_LIMITS.chatBurstSeconds + 1) * SEC)).not.toThrow();
  });
});

describe('who can end a meeting', () => {
  it('the person who started it, or any administrator; nobody else', () => {
    const hub = new MeetHub();
    const room = open(hub, member('Starter'));
    const starter = withStream(hub, member('Starter'), room);
    const plain = withStream(hub, member('Bia'), room);
    const adm = withStream(hub, admin('Adm'), room);
    failsWith(() => hub.end(plain.peer), 403);
    hub.end(adm.peer); // an administrator who did not start it
    expect(hub.find(room.code)).toBeNull();
    expect(allEvents(starter.s, 'closed').at(-1)).toEqual({ event: 'closed', data: { reason: 'ended' } });
    const again = open(hub, member('Starter'));
    hub.end(hub.join(member('Starter'), again.code, T0).peer);
    expect(hub.find(again.code)).toBeNull();
  });
});

describe('the size of a meeting', () => {
  it('holds as many people as the limit says, guests included', () => {
    const hub = new MeetHub();
    const room = open(hub, admin('Ana'));
    const host = hub.join(admin('Ana'), room.code, T0).peer;
    hub.invite(host, { all: true });
    for (let i = 1; i < MEET_LIMITS.maxParticipants; i++) hub.join(guest(`G${i}`), room.code, T0);
    expect(hub.dto(room).participants).toBe(MEET_LIMITS.maxParticipants);
    failsWith(() => hub.join(guest('One more'), room.code, T0), 409);
  });
});
