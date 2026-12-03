import { describe, expect, it, vi } from 'vitest';
import type { MeetSignal } from '@cashew/shared';
import { PeerLink, type LinkState, type PeerLinkOptions } from './peerLink';
import { FakeStream, fakeStream, track } from './meetHarness';

/** A browser's RTCPeerConnection, reduced to what the link uses and made controllable. */
class FakeSender {
  track: unknown = null;
  params: { encodings?: Array<{ maxBitrate?: number }> } = {};
  replaced: unknown[] = [];
  replaceTrack = vi.fn(async (t: unknown) => {
    this.track = t;
    this.replaced.push(t);
  });
  getParameters() {
    return this.params;
  }
  setParameters = vi.fn(async (p: typeof this.params) => void (this.params = p));
}
class FakeTransceiver {
  direction: string;
  sender = new FakeSender();
  receiver: { track: { kind: string } };
  constructor(kind: string, dir: string) {
    this.direction = dir;
    this.receiver = { track: { kind } };
  }
}
class FakePc {
  signalingState = 'stable';
  connectionState = 'new';
  localDescription: { type: string; sdp: string } | null = null;
  remote: Array<{ type: string; sdp: string }> = [];
  candidates: unknown[] = [];
  transceivers: FakeTransceiver[] = [];
  closed = false;
  restarted = 0;
  onicecandidate: ((e: unknown) => void) | null = null;
  ontrack: ((e: unknown) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  onnegotiationneeded: (() => void) | null = null;
  failSetRemote = false;
  private pending = false;
  constructor(readonly cfg: unknown) {}
  addTransceiver(src: unknown, init: { direction: string }) {
    const kind = typeof src === 'string' ? src : (src as { kind: string }).kind;
    const t = new FakeTransceiver(kind, init.direction);
    if (typeof src !== 'string') t.sender.track = src;
    this.transceivers.push(t);
    // A browser fires "negotiation needed" once for a batch of changes, not once per change.
    if (!this.pending) {
      this.pending = true;
      queueMicrotask(() => {
        this.pending = false;
        this.onnegotiationneeded?.();
      });
    }
    return t;
  }
  getTransceivers() {
    return this.transceivers;
  }
  getSenders() {
    return this.transceivers.map((t) => t.sender);
  }
  async setLocalDescription() {
    const type = this.signalingState === 'have-remote-offer' ? 'answer' : 'offer';
    this.localDescription = { type, sdp: `sdp-${type}` };
    this.signalingState = type === 'offer' ? 'have-local-offer' : 'stable';
  }
  async setRemoteDescription(d: { type: string; sdp: string }) {
    if (this.failSetRemote) throw new Error('bad sdp');
    this.remote.push(d);
    if (d.type === 'offer') {
      this.signalingState = 'have-remote-offer';
      if (!this.transceivers.length)
        this.transceivers.push(new FakeTransceiver('audio', 'recvonly'), new FakeTransceiver('video', 'recvonly'));
    } else this.signalingState = 'stable';
  }
  async addIceCandidate(c: unknown) {
    this.candidates.push(c);
  }
  restartIce() {
    this.restarted++;
  }
  close() {
    this.closed = true;
  }
  setState(s: string) {
    this.connectionState = s;
    this.onconnectionstatechange?.();
  }
}

function make(over: Partial<PeerLinkOptions> = {}) {
  let pc!: FakePc;
  const sent: MeetSignal[] = [];
  const states: LinkState[] = [];
  const streams: unknown[] = [];
  const audio = track('audio');
  const video = track('video');
  const link = new PeerLink({
    iceServers: [{ urls: ['stun:s.example.test'] }],
    polite: false,
    tracks: () => ({ audio, video }),
    send: (s) => sent.push(s),
    onStream: (s) => streams.push(s),
    onState: (s) => states.push(s),
    create: (cfg) => (pc = new FakePc(cfg)) as unknown as RTCPeerConnection,
    makeStream: () => fakeStream(),
    ...over,
  });
  return { link, pc, sent, states, streams, audio, video };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('calling', () => {
  it('opens one audio line and one video line, both ways, with what is on now, and sends the offer', async () => {
    const { link, pc, sent, audio, video } = make();
    link.call();
    expect(pc.transceivers.map((t) => [t.receiver.track.kind, t.direction, t.sender.track])).toEqual([
      ['audio', 'sendrecv', audio],
      ['video', 'sendrecv', video],
    ]);
    await tick();
    expect(sent).toEqual([{ kind: 'description', type: 'offer', sdp: 'sdp-offer' }]);
    expect(pc.cfg).toMatchObject({ iceServers: [{ urls: ['stun:s.example.test'] }], bundlePolicy: 'max-bundle' });
  });

  it('with the camera off the line is still opened, so the camera can come on later without renegotiating', async () => {
    const { link, pc } = make({ tracks: () => ({ audio: track('audio'), video: null }) });
    link.call();
    expect(pc.transceivers[1]!.receiver.track.kind).toBe('video');
    expect(pc.transceivers[1]!.sender.track).toBeNull();
  });

  it('applies the answer, then the candidates that follow it, in order', async () => {
    const { link, pc } = make();
    link.call();
    await tick();
    void link.handle({ kind: 'description', type: 'answer', sdp: 'their-answer' });
    void link.handle({ kind: 'candidate', candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 });
    await tick();
    expect(pc.remote).toEqual([{ type: 'answer', sdp: 'their-answer' }]);
    expect(pc.candidates).toEqual([{ candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: undefined }]);
  });

  it('sends each of its own candidates, and nothing for the end of them', () => {
    const { pc, sent } = make();
    pc.onicecandidate!({ candidate: { candidate: 'candidate:9', sdpMid: '1', sdpMLineIndex: 1, usernameFragment: 'u' } });
    pc.onicecandidate!({ candidate: null });
    expect(sent).toEqual([{ kind: 'candidate', candidate: 'candidate:9', sdpMid: '1', sdpMLineIndex: 1, usernameFragment: 'u' }]);
  });
});

describe('answering', () => {
  it('an offer is answered with sending turned on and what is on now put on both lines', async () => {
    const { link, pc, sent, audio, video } = make();
    await link.handle({ kind: 'description', type: 'offer', sdp: 'their-offer' });
    expect(pc.transceivers.map((t) => [t.direction, t.sender.track])).toEqual([
      ['sendrecv', audio],
      ['sendrecv', video],
    ]);
    expect(sent).toEqual([{ kind: 'description', type: 'answer', sdp: 'sdp-answer' }]);
  });

  it('one that cannot be applied is dropped without breaking what comes after it', async () => {
    const { link, pc, sent } = make();
    pc.failSetRemote = true;
    await link.handle({ kind: 'description', type: 'offer', sdp: 'broken' });
    pc.failSetRemote = false;
    await link.handle({ kind: 'description', type: 'offer', sdp: 'good' });
    expect(sent).toEqual([{ kind: 'description', type: 'answer', sdp: 'sdp-answer' }]);
  });
});

describe('both calling at once', () => {
  it("the side that does not give way ignores the other's offer, and its candidates", async () => {
    const { link, pc, sent } = make({ polite: false });
    link.call();
    await tick();
    expect(pc.signalingState).toBe('have-local-offer');
    await link.handle({ kind: 'description', type: 'offer', sdp: 'collision' });
    expect(pc.remote).toEqual([]);
    expect(sent).toHaveLength(1);
    await expect(link.handle({ kind: 'candidate', candidate: 'candidate:7', sdpMid: '0', sdpMLineIndex: 0 })).resolves.toBeUndefined();
  });

  it("the side that gives way takes the other's offer", async () => {
    const { link, pc } = make({ polite: true });
    link.call();
    await tick();
    await link.handle({ kind: 'description', type: 'offer', sdp: 'collision' });
    expect(pc.remote).toEqual([{ type: 'offer', sdp: 'collision' }]);
  });
});

describe('media and state', () => {
  it('a track coming in is added to ONE stream that is handed over each time, and a track is never added twice', () => {
    class Collecting extends FakeStream {
      addTrack(t: unknown) {
        this.tracks.push(t);
      }
    }
    const stream = new Collecting([]);
    const { pc, streams } = make({ makeStream: () => stream as unknown as MediaStream });
    const a = track('audio');
    const v = track('video');
    pc.ontrack!({ track: a });
    pc.ontrack!({ track: v });
    pc.ontrack!({ track: v });
    expect(stream.tracks).toEqual([a, v]);
    expect(streams).toHaveLength(3);
    expect(new Set(streams).size).toBe(1);
  });

  it('swaps a track on the right line without renegotiating', async () => {
    const { link, pc, sent } = make();
    link.call();
    await tick();
    const t = track('video');
    await link.replace('video', t);
    expect(pc.transceivers[1]!.sender.replaced.at(-1)).toBe(t);
    await link.replace('video', null);
    expect(pc.transceivers[1]!.sender.replaced.at(-1)).toBeNull();
    expect(sent).toHaveLength(1); // only the first offer
  });

  it('caps what the video sends, and a browser that refuses is no problem', async () => {
    const { link, pc } = make();
    link.call();
    await link.limitVideo(800_000);
    expect(pc.transceivers[1]!.sender.params.encodings![0]!.maxBitrate).toBe(800_000);
    pc.transceivers[1]!.sender.setParameters.mockRejectedValueOnce(new Error('no'));
    await expect(link.limitVideo(400_000)).resolves.toBeUndefined();
  });
});

describe('the state of the connection', () => {
  it('reports connecting and connected', () => {
    const { pc, states } = make();
    pc.setState('connecting');
    pc.setState('connected');
    pc.setState('disconnected');
    expect(states).toEqual(['connecting', 'connected', 'connecting']);
  });

  it('a failure asks for a new network path twice, and only then gives up', () => {
    const { pc, states } = make();
    pc.setState('failed');
    pc.setState('failed');
    expect(pc.restarted).toBe(2);
    expect(states).toEqual(['connecting', 'connecting']);
    pc.setState('failed');
    expect(pc.restarted).toBe(2);
    expect(states.at(-1)).toBe('failed');
  });

  it('a connection that works again gets its attempts back', () => {
    const { pc, states } = make();
    pc.setState('failed');
    pc.setState('connected');
    pc.setState('failed');
    pc.setState('failed');
    expect(pc.restarted).toBe(3);
    expect(states.at(-1)).toBe('connecting');
  });

  it('closing lets go of everything, tells the owner once, and nothing is handled afterwards', async () => {
    const { link, pc, sent, states } = make();
    link.call();
    await tick();
    link.close();
    link.close();
    expect(pc.closed).toBe(true);
    expect(states.filter((s) => s === 'closed')).toHaveLength(1);
    expect(pc.onicecandidate).toBeNull();
    await link.handle({ kind: 'description', type: 'offer', sdp: 'late' });
    expect(pc.remote).toEqual([]);
    expect(sent).toHaveLength(1);
  });
});
