import { describe, expect, it, vi } from 'vitest';
import type { MeetState } from '@cashew/shared';
import { ApiError } from '../../../lib/api';
import { MeetingController, videoBitrateFor } from './controller';
import { CODE, ID_A, ID_B, ID_C, ME, joined, rig, track, type Rig } from './meetHarness';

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
async function inCall(peers: Array<{ peerId: string; name: string; state?: MeetState }> = [{ peerId: ID_A, name: 'Ana' }], over = {}) {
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
    expect(r.openMedia).toHaveBeenCalledWith({ audio: true, video: true });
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
      data: { peer: { peerId: ID_C, name: 'Caio', state: { audio: false, video: false, screen: false } } },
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
      data: { peer: { peerId: ID_C, name: 'Caio', state: { audio: false, video: false, screen: false } } },
    });
    r.signaling().emit({ event: 'signal', data: { from: ID_C, signal: candidate } });
    r.signaling().emit({ event: 'signal', data: { from: ID_B, signal: offer } });
    expect(r.links.size).toBe(0);
  });

  it('a person who arrives twice is listed once', async () => {
    const { c, r } = await inCall([]);
    const peer = { peerId: ID_C, name: 'Caio', state: { audio: false, video: false, screen: false } };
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
    expect(c.getSnapshot().endedBy).toBe('ended');
    c.dismissEnded();
    expect(c.getSnapshot().endedBy).toBeNull();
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
    expect(r.unload).toHaveBeenCalledWith(ME);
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
