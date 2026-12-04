import { describe, expect, it, vi } from 'vitest';
import type { MeetJoinedDto } from '@cashew/shared';
import { ApiError } from '../../lib/api';
import { MeetingController, videoBitrateFor } from './controller';
import { CODE, ID_A, ID_B, ID_C, ME, chatMessage, joined, locks, peerDto, rig, track, type PeerSpec, type Rig } from './meetHarness';

const offer = { kind: 'description', type: 'offer', sdp: 'v=0' } as const;
const candidate = { kind: 'candidate', candidate: 'candidate:1 1 udp 1 10.0.0.1 1 typ host', sdpMid: '0', sdpMLineIndex: 0 } as const;
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A controller in the lobby of a meeting, with devices granted. */
async function inLobby(r: Rig = rig()) {
  const c = new MeetingController(r.deps);
  c.openLobby(CODE);
  await flush();
  return { c, r };
}
/** ...and joined, with `peers` already in the call. */
async function inCall(peers: PeerSpec[] = [{ peerId: ID_A, name: 'Ana' }], over: Partial<MeetJoinedDto> = {}) {
  const r = rig(joined(peers, over));
  const { c } = await inLobby(r);
  await c.join();
  return { c, r };
}

describe('the lobby', () => {
  it('asks for the devices and shows the person to themselves; nothing is sent to the server', async () => {
    const { c, r } = await inLobby();
    const s = c.getSnapshot();
    expect(s).toMatchObject({ phase: 'lobby', code: CODE, mic: true, cam: true, preparing: false, problems: {} });
    expect(s.localStream).not.toBeNull();
    expect(r.openMedia).toHaveBeenCalledWith({ audio: true, video: true, audioInput: null, videoInput: null });
    expect(r.api.join).not.toHaveBeenCalled();
  });

  it('a device that cannot be used is a reason, not a blocker', async () => {
    const r = rig();
    r.openMedia.mockResolvedValueOnce({ audio: r.media.audio, video: null, problems: { video: 'denied' } });
    const { c } = await inLobby(r);
    expect(c.getSnapshot()).toMatchObject({ mic: true, cam: false, problems: { video: 'denied' }, localStream: null });
    await c.join();
    expect(c.getSnapshot().phase).toBe('live');
  });

  it('leaving the lobby lets go of the devices', async () => {
    const { c, r } = await inLobby();
    c.closeLobby();
    expect(r.media.audio.stopped).toBe(true);
    expect(r.media.video.stopped).toBe(true);
    expect(c.getSnapshot()).toMatchObject({ phase: 'home', code: null, mic: false, cam: false });
  });

  it('devices that arrive after the person already left are let go at once', async () => {
    const r = rig();
    let release!: (m: Awaited<ReturnType<Rig['openMedia']>>) => void;
    r.openMedia.mockReturnValueOnce(new Promise((res) => (release = res)));
    const c = new MeetingController(r.deps);
    c.openLobby(CODE);
    c.closeLobby();
    release({ audio: r.media.audio, video: r.media.video, problems: {} });
    await flush();
    expect(r.media.audio.stopped && r.media.video.stopped).toBe(true);
    expect(c.getSnapshot().phase).toBe('home');
  });

  it('opening the same lobby twice asks the devices once; the lobby of a live call is not replaced', async () => {
    const { c, r } = await inLobby();
    c.openLobby(CODE);
    expect(r.openMedia).toHaveBeenCalledTimes(1);
    await c.join();
    c.openLobby('zzzz-zzzz-zzzz-zzzz');
    expect(c.getSnapshot()).toMatchObject({ phase: 'live', code: CODE });
  });
});

describe('joining', () => {
  it('joins by code, opens the line, calls everybody already there and says what is on', async () => {
    const { c, r } = await inCall([
      { peerId: ID_A, name: 'Ana' },
      { peerId: ID_B, name: 'Bia', state: { audio: true, video: true, screen: false } },
    ]);
    expect(r.api.join).toHaveBeenCalledWith(CODE);
    const s = c.getSnapshot();
    expect(s.phase).toBe('live');
    expect(s.participants.map((p) => [p.name, p.connection])).toEqual([
      ['Ana', 'connecting'],
      ['Bia', 'connecting'],
    ]);
    expect(r.signaling().started).toBe(true);
    expect(r.links.get(ID_A)!.calls).toBe(1);
    expect(r.links.get(ID_B)!.calls).toBe(1);
    expect(r.links.get(ID_A)!.opts.iceServers).toEqual([{ urls: ['stun:stun.example.test:3478'] }]);
    expect(r.api.state).toHaveBeenCalledWith(ME, { audio: true, video: true, screen: false });
  });

  it('the first person has nobody to call and waits', async () => {
    const { c, r } = await inCall([]);
    expect(c.getSnapshot().participants).toEqual([]);
    expect(r.links.size).toBe(0);
  });

  it("a refusal returns to the lobby with the server's words", async () => {
    const r = rig(new ApiError(409, 'conflict', 'This meeting is full.'));
    const { c } = await inLobby(r);
    await c.join();
    expect(c.getSnapshot()).toMatchObject({ phase: 'lobby', error: 'This meeting is full.' });
    expect(r.signaling).toBeDefined();
  });

  it('leaving while the answer is on its way takes the place back', async () => {
    const r = rig(joined([]));
    let answer!: (v: ReturnType<typeof joined>) => void;
    r.api.join.mockReturnValueOnce(new Promise((res) => (answer = res)));
    const { c } = await inLobby(r);
    const pending = c.join();
    c.closeLobby(); // phase is "joining": a no-op, so the call below is the real way out
    c.leave();
    answer(joined([]));
    await pending;
    expect(r.api.leave).toHaveBeenCalledWith(ME);
    expect(c.getSnapshot().phase).toBe('home');
  });

  it('a browser that cannot make a connection marks that person as "could not connect" and keeps the call', async () => {
    const r = rig(joined([{ peerId: ID_A, name: 'Ana' }]));
    r.deps.link = () => {
      throw new ReferenceError('RTCPeerConnection is not defined');
    };
    const { c } = await inLobby(r);
    await c.join();
    expect(c.getSnapshot().phase).toBe('live');
    expect(c.getSnapshot().participants[0]!.connection).toBe('failed');
    expect(r.api.state).toHaveBeenCalled(); // the rest of the join went through
  });

  it('who gives way in a collision is decided the same way on both sides', async () => {
    const { r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    const mine = r.links.get(ID_A)!.opts.polite;
    expect(mine).toBe(ME < ID_A);
    expect(ID_A < ME).toBe(!mine); // the other side computes the opposite
  });
});

describe('what the others do', () => {
  it('somebody who arrives calls us: the connection starts with their offer, not before', async () => {
    const { c, r } = await inCall([]);
    r.signaling().emit({
      event: 'peer_joined',
      data: { peer: peerDto({ peerId: ID_C, name: 'Caio' }) },
    });
    expect(c.getSnapshot().participants.map((p) => p.name)).toEqual(['Caio']);
    expect(r.links.size).toBe(0);
    r.signaling().emit({ event: 'signal', data: { from: ID_C, signal: offer } });
    expect(r.links.get(ID_C)!.handled).toEqual([offer]);
    expect(r.links.get(ID_C)!.calls).toBe(0); // answering, not calling
    r.signaling().emit({ event: 'signal', data: { from: ID_C, signal: candidate } });
    expect(r.links.get(ID_C)!.handled).toEqual([offer, candidate]);
  });

  it('ignores what cannot be right: a candidate with no offer, a message from a stranger', async () => {
    const { r } = await inCall([]);
    r.signaling().emit({
      event: 'peer_joined',
      data: { peer: peerDto({ peerId: ID_C, name: 'Caio' }) },
    });
    r.signaling().emit({ event: 'signal', data: { from: ID_C, signal: candidate } });
    r.signaling().emit({ event: 'signal', data: { from: ID_B, signal: offer } });
    expect(r.links.size).toBe(0);
  });

  it('a person who arrives twice is listed once', async () => {
    const { c, r } = await inCall([]);
    const peer = peerDto({ peerId: ID_C, name: 'Caio' });
    r.signaling().emit({ event: 'peer_joined', data: { peer } });
    r.signaling().emit({ event: 'peer_joined', data: { peer } });
    expect(c.getSnapshot().participants).toHaveLength(1);
  });

  it('follows their microphone, camera and screen, their stream and their connection', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    r.signaling().emit({ event: 'peer_state', data: { peerId: ID_A, state: { audio: true, video: false, screen: true } } });
    expect(c.getSnapshot().participants[0]!.state).toEqual({ audio: true, video: false, screen: true });
    const stream = { id: 'remote' } as unknown as MediaStream;
    const seen = vi.fn();
    c.subscribe(seen);
    r.links.get(ID_A)!.opts.onStream(stream);
    r.links.get(ID_A)!.opts.onState('connected');
    expect(c.getSnapshot().participants[0]).toMatchObject({ stream, connection: 'connected' });
    expect(seen).toHaveBeenCalled();
    r.links.get(ID_A)!.opts.onState('failed');
    expect(c.getSnapshot().participants[0]!.connection).toBe('failed');
  });

  it('when somebody leaves their connection is closed and they disappear', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    r.signaling().emit({ event: 'peer_left', data: { peerId: ID_A } });
    expect(r.links.get(ID_A)!.closed).toBe(true);
    expect(c.getSnapshot().participants).toEqual([]);
  });

  it('sends what the link produces to the right person, and caps the picture by how many are in the call', async () => {
    const { r } = await inCall([
      { peerId: ID_A, name: 'Ana' },
      { peerId: ID_B, name: 'Bia' },
    ]);
    r.links.get(ID_B)!.opts.send(candidate);
    expect(r.signaling().sent).toEqual([{ to: ID_B, signal: candidate }]);
    r.links.get(ID_A)!.opts.onState('connected');
    expect(r.links.get(ID_A)!.limits).toEqual([videoBitrateFor(2)]);
    expect(videoBitrateFor(1)).toBeGreaterThan(videoBitrateFor(3));
    expect(videoBitrateFor(3)).toBeGreaterThan(videoBitrateFor(5));
  });

  it('hands each link what is on right now (the screen when it is shared)', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    const tracks = r.links.get(ID_A)!.opts.tracks;
    expect(tracks()).toEqual({ audio: r.media.audio, video: r.media.video });
    await c.toggleScreen();
    expect(tracks().video).toBe(r.media.screen);
  });
});

describe('microphone, camera and screen', () => {
  it('the microphone is muted by switching the track, and the others are told', async () => {
    const { c, r } = await inCall();
    await c.toggleMic();
    expect(r.media.audio.enabled).toBe(false);
    expect(c.getSnapshot().mic).toBe(false);
    expect(r.api.state).toHaveBeenLastCalledWith(ME, { audio: false, video: true, screen: false });
    await c.toggleMic();
    expect(r.media.audio.enabled).toBe(true);
  });

  it('a microphone that was never available is asked for again, and put on every connection', async () => {
    const r = rig(joined([{ peerId: ID_A, name: 'Ana' }]));
    r.openMedia.mockResolvedValueOnce({ audio: null, video: r.media.video, problems: { audio: 'denied' } });
    const { c } = await inLobby(r);
    await c.join();
    expect(c.getSnapshot()).toMatchObject({ mic: false, problems: { audio: 'denied' } });
    await c.toggleMic();
    expect(c.getSnapshot()).toMatchObject({ mic: true, problems: {} });
    expect(r.links.get(ID_A)!.replaced).toContainEqual(['audio', r.media.audio]);
  });

  it('a microphone that is still refused stays off and says why', async () => {
    const r = rig();
    r.openMedia.mockResolvedValueOnce({ audio: null, video: null, problems: { audio: 'denied', video: 'denied' } });
    const { c } = await inLobby(r);
    r.openMedia.mockResolvedValueOnce({ audio: null, video: null, problems: { audio: 'denied' } });
    await c.toggleMic();
    expect(c.getSnapshot()).toMatchObject({ mic: false, problems: { audio: 'denied', video: 'denied' } });
  });

  it('turning the camera off lets the device go (its light), sends nothing instead of a black picture, and on asks again', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    await c.toggleCam();
    expect(r.media.video.stopped).toBe(true);
    expect(c.getSnapshot()).toMatchObject({ cam: false, localStream: null });
    expect(r.links.get(ID_A)!.replaced.at(-1)).toEqual(['video', null]);
    const again = track('video');
    r.openMedia.mockResolvedValueOnce({ audio: null, video: again, problems: {} });
    await c.toggleCam();
    expect(c.getSnapshot().cam).toBe(true);
    expect(r.links.get(ID_A)!.replaced.at(-1)).toEqual(['video', again]);
    expect(r.api.state).toHaveBeenLastCalledWith(ME, { audio: true, video: true, screen: false });
  });

  it('sharing the screen replaces the picture on every connection, shows the screen to the person and tells the others', async () => {
    const { c, r } = await inCall([
      { peerId: ID_A, name: 'Ana' },
      { peerId: ID_B, name: 'Bia' },
    ]);
    await c.toggleScreen();
    expect(c.getSnapshot().screen).toBe(true);
    for (const id of [ID_A, ID_B]) expect(r.links.get(id)!.replaced.at(-1)).toEqual(['video', r.media.screen]);
    expect(r.api.state).toHaveBeenLastCalledWith(ME, { audio: true, video: true, screen: true });
    await c.toggleScreen();
    expect(r.media.screen.stopped).toBe(true);
    for (const id of [ID_A, ID_B]) expect(r.links.get(id)!.replaced.at(-1)).toEqual(['video', r.media.video]); // back to the camera
    expect(c.getSnapshot().screen).toBe(false);
  });

  it('the browser\'s own "stop sharing" button ends it too', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    await c.toggleScreen();
    r.media.screen.onended!();
    await flush();
    expect(c.getSnapshot().screen).toBe(false);
    expect(r.links.get(ID_A)!.replaced.at(-1)).toEqual(['video', r.media.video]);
  });

  it('turning the camera off while sharing keeps the screen going; on again does not replace the screen', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    await c.toggleScreen();
    const before = r.links.get(ID_A)!.replaced.length;
    await c.toggleCam();
    expect(r.links.get(ID_A)!.replaced).toHaveLength(before);
    expect(c.getSnapshot()).toMatchObject({ screen: true, cam: false });
  });

  it('closing the screen picker is not an error, and a browser that cannot share changes nothing', async () => {
    const { c, r } = await inCall();
    r.openScreen.mockResolvedValueOnce(null);
    await c.toggleScreen();
    r.openScreen.mockRejectedValueOnce(new TypeError('x'));
    await c.toggleScreen();
    expect(c.getSnapshot().screen).toBe(false);
  });
});

describe('the end of a call', () => {
  const expectClean = (c: MeetingController, r: Rig, id = ID_A) => {
    expect(r.signaling().stopped).toBe(true);
    expect(r.links.get(id)!.closed).toBe(true);
    for (const t of [r.media.audio, r.media.video]) expect(t.stopped).toBe(true);
    expect(c.getSnapshot()).toMatchObject({
      phase: 'home',
      participants: [],
      mic: false,
      cam: false,
      screen: false,
      localStream: null,
      code: null,
    });
  };

  it('leaving tells the server, closes the line and every connection and lets every device go', async () => {
    const { c, r } = await inCall();
    c.leave();
    expect(r.api.leave).toHaveBeenCalledWith(ME);
    expectClean(c, r);
    expect(c.getSnapshot().endedBy).toBeNull();
  });

  it('ending for everyone says so to the server, and also lets everything go', async () => {
    const { c, r } = await inCall(undefined, { host: true });
    c.endForEveryone();
    expect(r.api.end).toHaveBeenCalledWith(ME);
    expectClean(c, r);
  });

  it('the screen being shared stops with the call', async () => {
    const { c, r } = await inCall();
    await c.toggleScreen();
    c.leave();
    expect(r.media.screen.stopped).toBe(true);
  });

  it('the server closing the call for the person says why, and lets everything go', async () => {
    const { c, r } = await inCall();
    r.signaling().emit({ event: 'closed', data: { reason: 'ended' } });
    expectClean(c, r);
    expect(c.getSnapshot()).toMatchObject({ endedBy: 'ended', endedCode: CODE });
    c.dismissEnded();
    expect(c.getSnapshot()).toMatchObject({ endedBy: null, endedCode: null });
  });

  it('a line that cannot be kept is "lost"; one that is coming back is only "reconnecting"', async () => {
    const { c, r } = await inCall();
    r.signaling().opts.onState('reconnecting');
    expect(c.getSnapshot()).toMatchObject({ phase: 'live', reconnecting: true });
    r.signaling().opts.onState('open');
    expect(c.getSnapshot().reconnecting).toBe(false);
    r.signaling().opts.onState('closed');
    expect(c.getSnapshot()).toMatchObject({ phase: 'home', endedBy: 'lost' });
  });

  it('closing the page tells the server at once, and closing the console ends everything', async () => {
    const { c, r } = await inCall();
    c.pageHidden();
    expect(r.api.leaveOnUnload).toHaveBeenCalledWith(ME);
    c.dispose();
    expect(r.api.leave).toHaveBeenCalledWith(ME);
    expect(r.media.video.stopped).toBe(true);
  });

  it('after a call the controller is ready for the next one', async () => {
    const { c, r } = await inCall();
    c.leave();
    r.openMedia.mockClear();
    c.openLobby(CODE);
    await flush();
    expect(r.openMedia).toHaveBeenCalledTimes(1);
    expect(c.getSnapshot().phase).toBe('lobby');
  });
});

/** ADR-0039: what an administrator locks, the chat, the invitations. */
const asModerator = { self: { kind: 'staff' as const, moderator: true, canUpload: true }, host: true };
const LOCKED_ALL = (...all: Array<'audio' | 'video' | 'screen' | 'chat'>) => locks({ all });
const emitLocks = (r: Rig, l: ReturnType<typeof locks>) => r.signaling().emit({ event: 'locks', data: { locks: l } });
const fakeRemote = () => {
  const a = track('audio');
  const v = track('video');
  return { a, v, stream: { getAudioTracks: () => [a], getVideoTracks: () => [v] } as unknown as MediaStream };
};

describe('what an administrator locks (for you)', () => {
  it('a meeting that is already locked turns off what you had on in the lobby, at once, and the others see it off', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana', moderator: true }], { locks: LOCKED_ALL('audio', 'video') });
    expect(c.getSnapshot()).toMatchObject({ mic: false, cam: false, myLocks: ['audio', 'video'] });
    expect(r.media.audio.enabled).toBe(false);
    expect(r.media.video.stopped).toBe(true);
    expect(r.api.state).toHaveBeenLastCalledWith(ME, { audio: false, video: false, screen: false });
  });

  it('a lock that arrives mid-call mutes the microphone, lets the camera go, stops the screen, and says so', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    await c.toggleScreen();
    emitLocks(r, locks({ peers: { [ME]: ['audio', 'video', 'screen'] } }));
    await flush();
    expect(c.getSnapshot()).toMatchObject({ mic: false, cam: false, screen: false, myLocks: ['audio', 'video', 'screen'] });
    expect(r.media.audio.enabled).toBe(false);
    expect(r.media.video.stopped).toBe(true);
    expect(r.media.screen.stopped).toBe(true);
    expect(r.api.state).toHaveBeenLastCalledWith(ME, { audio: false, video: false, screen: false });
  });

  it('while locked, nothing turns it back on: the microphone, the camera and the screen buttons do nothing', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], { locks: LOCKED_ALL('audio', 'video', 'screen') });
    r.openMedia.mockClear();
    await c.toggleMic();
    await c.toggleCam();
    await c.toggleScreen();
    expect(c.getSnapshot()).toMatchObject({ mic: false, cam: false, screen: false });
    expect(r.openMedia).not.toHaveBeenCalled();
    expect(r.openScreen).not.toHaveBeenCalled();
  });

  it('once an administrator unlocks, the person can use them again', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], { locks: LOCKED_ALL('audio') });
    emitLocks(r, locks());
    await flush();
    expect(c.getSnapshot().myLocks).toEqual([]);
    await c.toggleMic(); // the track was only disabled: this switches it on
    expect(c.getSnapshot().mic).toBe(true);
  });

  it('a lock for one person holds for that person only; an administrator is never locked', async () => {
    const guest = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    emitLocks(guest.r, locks({ peers: { [ID_B]: ['audio'] }, all: [] }));
    expect(guest.c.getSnapshot().myLocks).toEqual([]);
    const admin = await inCall([{ peerId: ID_A, name: 'Ana' }], asModerator);
    emitLocks(admin.r, LOCKED_ALL('audio', 'chat'));
    await flush();
    expect(admin.c.getSnapshot().myLocks).toEqual([]);
    expect(admin.c.getSnapshot().mic).toBe(true);
  });

  it("shows what is locked for each of the others (everybody's locks included), except administrators", async () => {
    const { c, r } = await inCall([
      { peerId: ID_A, name: 'Ana', moderator: true },
      { peerId: ID_B, name: 'Bia', kind: 'guest' },
    ]);
    emitLocks(r, locks({ all: ['chat'], peers: { [ID_B]: ['audio'] } }));
    const [ana, bia] = c.getSnapshot().participants;
    expect(ana!.locked).toEqual([]);
    expect(bia!.locked).toEqual(['chat', 'audio']);
  });

  it('what comes in from somebody locked is switched off on this side too, even if their page kept sending', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    const remote = fakeRemote();
    r.links.get(ID_A)!.opts.onStream(remote.stream);
    expect([remote.a.enabled, remote.v.enabled]).toEqual([true, true]);
    emitLocks(r, locks({ peers: { [ID_A]: ['audio'] } }));
    expect([remote.a.enabled, remote.v.enabled]).toEqual([false, true]);
    emitLocks(r, locks({ peers: { [ID_A]: ['video'] } }));
    expect([remote.a.enabled, remote.v.enabled]).toEqual([true, false]);
    // while they share the screen, the video line is the screen: that is the lock that counts
    r.signaling().emit({ event: 'peer_state', data: { peerId: ID_A, state: { audio: true, video: false, screen: true } } });
    expect(remote.v.enabled).toBe(true);
    emitLocks(r, locks({ peers: { [ID_A]: ['screen'] } }));
    expect(remote.v.enabled).toBe(false);
    emitLocks(r, locks());
    expect([remote.a.enabled, remote.v.enabled]).toEqual([true, true]);
    void c;
  });

  it('an administrator locks and unlocks through the server and learns why it did not work', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], asModerator);
    expect(await c.lock('all', ['audio', 'video'], true)).toBeNull();
    expect(r.api.lock).toHaveBeenCalledWith(ME, { target: 'all', caps: ['audio', 'video'], locked: true });
    r.api.lock.mockRejectedValueOnce(new ApiError(403, 'forbidden', 'Only an administrator can lock or unlock the others.'));
    expect(await c.lock(ID_A, ['chat'], false)).toBe('Only an administrator can lock or unlock the others.');
  });
});

describe('chat', () => {
  it('a newcomer starts with the latest messages, and a message that arrives is added once', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], { chat: [chatMessage({ id: 1, text: 'before' })] });
    expect(c.getSnapshot().chat.map((m) => m.text)).toEqual(['before']);
    const msg = chatMessage({ id: 2, text: 'now' });
    r.signaling().emit({ event: 'chat', data: { message: msg } });
    r.signaling().emit({ event: 'chat', data: { message: msg } }); // a replay after a reconnect
    expect(c.getSnapshot().chat.map((m) => m.text)).toEqual(['before', 'now']);
  });

  it('keeps only the latest 100 in memory', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    for (let i = 1; i <= 130; i++) r.signaling().emit({ event: 'chat', data: { message: chatMessage({ id: i, text: `m${i}` }) } });
    const chat = c.getSnapshot().chat;
    expect(chat).toHaveLength(100);
    expect(chat[0]!.text).toBe('m31');
    expect(chat.at(-1)!.text).toBe('m130');
  });

  it('counts what arrives while the chat is closed, never your own, and reading it clears the count', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    r.signaling().emit({ event: 'chat', data: { message: chatMessage({ id: 1 }) } });
    r.signaling().emit({ event: 'chat', data: { message: chatMessage({ id: 2, from: ME, name: 'Me' }) } });
    expect(c.getSnapshot().unread).toBe(1);
    c.setChatOpen(true);
    expect(c.getSnapshot().unread).toBe(0);
    r.signaling().emit({ event: 'chat', data: { message: chatMessage({ id: 3 }) } });
    expect(c.getSnapshot().unread).toBe(0); // it is open: you are reading it
    c.setChatOpen(false);
    r.signaling().emit({ event: 'chat', data: { message: chatMessage({ id: 4 }) } });
    expect(c.getSnapshot().unread).toBe(1);
  });

  it('sends a line through the server, and says why when it was refused', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    expect(await c.sendChat('hi')).toBeNull();
    expect(r.api.chat).toHaveBeenCalledWith(ME, 'hi');
    r.api.chat.mockRejectedValueOnce(new ApiError(429, 'rate_limited', 'You are sending messages too fast. Wait a moment.'));
    expect(await c.sendChat('again')).toBe('You are sending messages too fast. Wait a moment.');
  });

  it('a locked chat is refused here without a request (the server would refuse it as well)', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], { locks: LOCKED_ALL('chat') });
    expect(await c.sendChat('hi')).toMatch(/locked/);
    expect(r.api.chat).not.toHaveBeenCalled();
  });

  it('the chat goes with the call: leaving clears it', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    r.signaling().emit({ event: 'chat', data: { message: chatMessage() } });
    c.leave();
    expect(c.getSnapshot()).toMatchObject({ chat: [], unread: 0, selfId: null, self: null, myLocks: [] });
  });
});

describe('files in the chat (ADR-0043)', () => {
  const pdf = () => new File([new Uint8Array([37, 80, 68, 70])], 'plan.pdf', { type: 'application/pdf' });

  it('who may share is what the server said: an administrator, or somebody allowed; the others are refused here without a request', async () => {
    const admin = await inCall([{ peerId: ID_A, name: 'Ana' }], { self: { kind: 'staff', moderator: true, canUpload: true }, host: true });
    expect(await admin.c.shareFile(pdf())).toBeNull();
    expect(admin.r.api.shareFile).toHaveBeenCalledWith(ME, expect.any(File), undefined);

    const plain = await inCall([{ peerId: ID_A, name: 'Ana', moderator: true }]);
    expect(await plain.c.shareFile(pdf())).toMatch(/cannot share files/);
    expect(plain.r.api.shareFile).not.toHaveBeenCalled();
  });

  it('a locked chat shares nothing, and the progress goes to whoever asked for it', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], {
      self: { kind: 'staff', moderator: false, canUpload: true },
      locks: locks({ peers: { [ME]: ['chat'] } }),
    });
    expect(await c.shareFile(pdf())).toMatch(/locked/);
    expect(r.api.shareFile).not.toHaveBeenCalled();
    const unlocked = await inCall([{ peerId: ID_A, name: 'Ana' }], { self: { kind: 'staff', moderator: false, canUpload: true } });
    const seen: number[] = [];
    unlocked.r.api.shareFile.mockImplementationOnce(async (_id: string, _f: File, on?: (n: number) => void) => void (on?.(0.5), on?.(1)));
    expect(await unlocked.c.shareFile(pdf(), (n) => seen.push(n))).toBeNull();
    expect(seen).toEqual([0.5, 1]);
  });

  it('says why the server refused (the kind, the size, the content, too fast) and keeps the call as it was', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], { self: { kind: 'staff', moderator: true, canUpload: true } });
    r.api.shareFile.mockRejectedValueOnce(new ApiError(415, 'file_rejected', 'The content of this file is not what its name says.'));
    expect(await c.shareFile(pdf())).toBe('The content of this file is not what its name says.');
    r.api.shareFile.mockRejectedValueOnce(new ApiError(429, 'rate_limited', 'You are sharing files too fast. Wait a moment.'));
    expect(await c.shareFile(pdf())).toBe('You are sharing files too fast. Wait a moment.');
    expect(c.getSnapshot().phase).toBe('live');
  });

  it('a file arrives as a chat message with its name and size, once, and counts as unread like any message', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }]);
    const m = chatMessage({ id: 7, text: '', file: { id: 'f'.repeat(32), name: 'plan.pdf', size: 2048 } });
    r.signaling().emit({ event: 'chat', data: { message: m } });
    r.signaling().emit({ event: 'chat', data: { message: m } });
    expect(c.getSnapshot().chat).toEqual([m]);
    expect(c.getSnapshot().unread).toBe(1);
  });

  it('downloads a file through the server and passes on a refusal', async () => {
    const { c, r } = await inCall();
    const file = { id: 'f'.repeat(32), name: 'plan.pdf' };
    expect(await c.downloadFile(file)).toBeNull();
    expect(r.api.downloadFile).toHaveBeenCalledWith(ME, file);
    r.api.downloadFile.mockRejectedValueOnce(new ApiError(404, 'not_found', 'This file does not exist or the meeting has ended.'));
    expect(await c.downloadFile(file)).toBe('This file does not exist or the meeting has ended.');
  });

  it('an administrator allows and stops one person, and says why it did not work', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], {
      self: { kind: 'staff', moderator: true, canUpload: true },
      host: true,
    });
    expect(await c.allowFiles(ID_A, true)).toBeNull();
    expect(r.api.allowFiles).toHaveBeenCalledWith(ME, { target: ID_A, allowed: true });
    r.api.allowFiles.mockRejectedValueOnce(new ApiError(403, 'forbidden', 'Only an administrator can allow others to share files.'));
    expect(await c.allowFiles(ID_A, false)).toBe('Only an administrator can allow others to share files.');
  });

  it('what the server says about who may share is shown: for another person in the list, for yourself on your own button, and newcomers arrive with it', async () => {
    const { c, r } = await inCall([
      { peerId: ID_A, name: 'Ana' },
      { peerId: ID_B, name: 'Bia', canUpload: true },
    ]);
    expect(c.getSnapshot().participants.map((p) => [p.name, p.canUpload])).toEqual([
      ['Ana', false],
      ['Bia', true],
    ]);
    r.signaling().emit({ event: 'peer_files', data: { peerId: ID_A, canUpload: true } });
    expect(c.getSnapshot().participants.find((p) => p.peerId === ID_A)!.canUpload).toBe(true);
    expect(c.getSnapshot().self!.canUpload).toBe(false);
    r.signaling().emit({ event: 'peer_files', data: { peerId: ME, canUpload: true } });
    expect(c.getSnapshot().self!.canUpload).toBe(true);
    r.signaling().emit({ event: 'peer_files', data: { peerId: ME, canUpload: false } });
    expect(c.getSnapshot().self!.canUpload).toBe(false);
    r.signaling().emit({ event: 'peer_joined', data: { peer: peerDto({ peerId: ID_C, name: 'Cris', canUpload: true }) } });
    expect(c.getSnapshot().participants.find((p) => p.peerId === ID_C)!.canUpload).toBe(true);
  });
});

describe('invitations and ending', () => {
  it('an administrator invites named people or everybody, and is told what happened', async () => {
    const { c, r } = await inCall([], asModerator);
    expect(await c.invite({ userIds: ['usr_aaaaaaaaaaaa'] })).toEqual({ done: { all: false, invited: 1, emailed: 1 } });
    expect(r.api.invite).toHaveBeenCalledWith(ME, { userIds: ['usr_aaaaaaaaaaaa'] });
    r.api.invite.mockRejectedValueOnce(new ApiError(403, 'forbidden', 'Only an administrator can invite people.'));
    expect(await c.invite({ all: true })).toEqual({ error: 'Only an administrator can invite people.' });
  });

  it('knows who you are in the call (a guest sees no moderator tools)', async () => {
    const guest = await inCall([{ peerId: ID_A, name: 'Ana', moderator: true }], {
      self: { kind: 'guest', moderator: false, canUpload: false },
    });
    expect(guest.c.getSnapshot().self).toEqual({ kind: 'guest', moderator: false, canUpload: false });
    const admin = await inCall([], asModerator);
    expect(admin.c.getSnapshot()).toMatchObject({ self: { kind: 'staff', moderator: true, canUpload: true }, host: true, selfId: ME });
  });

  it('an administrator ends the meeting for everybody, and everything is let go', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], asModerator);
    c.endForEveryone();
    expect(r.api.end).toHaveBeenCalledWith(ME);
    expect(c.getSnapshot().phase).toBe('home');
    expect(r.media.video.stopped).toBe(true);
  });

  it('the bit rate falls as the call grows, down to a light one for a big meeting', async () => {
    expect(videoBitrateFor(1)).toBeGreaterThan(videoBitrateFor(3));
    expect(videoBitrateFor(3)).toBeGreaterThan(videoBitrateFor(5));
    expect(videoBitrateFor(5)).toBeGreaterThan(videoBitrateFor(9));
  });
});

/** Which microphone, speaker and camera: switched during the call, remembered in this browser, and never at the cost of the call. */
describe('choosing the devices', () => {
  const PC_MIC = 'pc-mic';
  const HEADSET = 'headset-out';
  const swap = (r: Rig) => {
    const next = track('audio');
    r.openMedia.mockResolvedValueOnce({ audio: next, video: null, problems: {} });
    return next;
  };

  it('opens what this browser remembers: the lobby asks for those devices', async () => {
    const r = rig();
    r.store.saved = { audioInput: PC_MIC, audioOutput: HEADSET, videoInput: 'cam-2' };
    const { c } = await inLobby(r);
    expect(r.openMedia).toHaveBeenCalledWith({ audio: true, video: true, audioInput: PC_MIC, videoInput: 'cam-2' });
    expect(c.getSnapshot().choice).toMatchObject({ audioInput: PC_MIC, audioOutput: HEADSET, videoInput: 'cam-2' });
  });

  it('another microphone during the call replaces the old one on every line, lets the old one go and is remembered', async () => {
    const { c, r } = await inCall([
      { peerId: ID_A, name: 'Ana' },
      { peerId: ID_B, name: 'Bia' },
    ]);
    const next = swap(r);
    await c.chooseMicrophone(PC_MIC);
    expect(r.openMedia).toHaveBeenLastCalledWith({ audio: true, video: false, audioInput: PC_MIC });
    for (const id of [ID_A, ID_B]) expect(r.links.get(id)!.replaced.at(-1)).toEqual(['audio', next]);
    expect(r.media.audio.stopped).toBe(true);
    expect(next.stopped).toBe(false);
    expect(c.getSnapshot().choice.audioInput).toBe(PC_MIC);
    expect(r.store.saved).toMatchObject({ audioInput: PC_MIC });
    expect(c.getSnapshot().micStream).not.toBeNull();
  });

  it('a muted person stays muted after switching to another microphone', async () => {
    const { c, r } = await inCall();
    await c.toggleMic(); // off
    r.api.state.mockClear();
    const next = swap(r);
    await c.chooseMicrophone(PC_MIC);
    expect(next.enabled).toBe(false);
    expect(c.getSnapshot().mic).toBe(false);
  });

  it('a microphone that cannot be opened changes nothing: the one in use keeps working', async () => {
    const { c, r } = await inCall();
    r.openMedia.mockResolvedValueOnce({ audio: null, video: null, problems: { audio: 'busy' } });
    await c.chooseMicrophone(PC_MIC);
    expect(r.media.audio.stopped).toBe(false);
    expect(c.getSnapshot()).toMatchObject({ mic: true, problems: { audio: 'busy' } });
    expect(r.store.saved).toBeNull();
  });

  it('a microphone locked by an administrator cannot be switched', async () => {
    const { c, r } = await inCall([{ peerId: ID_A, name: 'Ana' }], { locks: locks({ all: ['audio'] }) });
    r.openMedia.mockClear();
    await c.chooseMicrophone(PC_MIC);
    expect(r.openMedia).not.toHaveBeenCalled();
  });

  it('leaving while the new microphone is still being opened lets it go at once', async () => {
    const { c, r } = await inCall();
    const next = track('audio');
    let release!: (m: Awaited<ReturnType<Rig['openMedia']>>) => void;
    r.openMedia.mockReturnValueOnce(new Promise((res) => (release = res)));
    const pending = c.chooseMicrophone(PC_MIC);
    c.leave();
    release({ audio: next, video: null, problems: {} });
    await pending;
    expect(next.stopped).toBe(true);
  });

  it('another camera: with the camera off it is only remembered; with it on the picture is swapped, and not while the screen is shared', async () => {
    const { c, r } = await inCall();
    await c.toggleCam(); // off
    r.openMedia.mockClear();
    await c.chooseCamera('cam-2');
    expect(r.openMedia).not.toHaveBeenCalled();
    expect(r.store.saved).toMatchObject({ videoInput: 'cam-2' });

    await c.toggleCam(); // on again, on the camera picked
    expect(r.openMedia).toHaveBeenLastCalledWith({ audio: false, video: true, videoInput: 'cam-2' });

    const next = track('video');
    r.openMedia.mockResolvedValueOnce({ audio: null, video: next, problems: {} });
    await c.chooseCamera('cam-3');
    expect(r.links.get(ID_A)!.replaced.at(-1)).toEqual(['video', next]);

    await c.toggleScreen();
    const other = track('video');
    r.openMedia.mockResolvedValueOnce({ audio: null, video: other, problems: {} });
    const before = r.links.get(ID_A)!.replaced.length;
    await c.chooseCamera('cam-4');
    expect(r.links.get(ID_A)!.replaced.length).toBe(before); // the screen is what is being sent
  });

  it('the speaker is remembered and shown; a speaker that disappears is let go of without forgetting it, and used again when it is back', async () => {
    const { c, r } = await inCall();
    r.list.current = { audioInputs: [], audioOutputs: [{ id: HEADSET, label: 'Headset' }], videoInputs: [] };
    await c.refreshDevices();
    c.chooseSpeaker(HEADSET);
    expect(c.getSnapshot().choice.audioOutput).toBe(HEADSET);
    expect(r.store.saved).toMatchObject({ audioOutput: HEADSET });

    r.list.current = { audioInputs: [], audioOutputs: [{ id: 'built-in', label: 'Speakers' }], videoInputs: [] };
    await c.refreshDevices(); // the headset was switched off
    expect(c.getSnapshot().choice.audioOutput).toBeNull();
    expect(r.store.saved).toMatchObject({ audioOutput: HEADSET }); // still remembered
  });

  it('what was picked and the list of devices survive leaving a meeting', async () => {
    const { c, r } = await inCall();
    r.list.current = { audioInputs: [{ id: PC_MIC, label: 'Computer' }], audioOutputs: [], videoInputs: [] };
    await c.refreshDevices();
    c.chooseSpeaker(HEADSET);
    c.leave();
    expect(c.getSnapshot()).toMatchObject({ phase: 'home', micStream: null });
    expect(c.getSnapshot().choice.audioOutput).toBe(HEADSET);
    expect(c.getSnapshot().devices.audioInputs).toHaveLength(1);
  });
});
