import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MEET_LIMITS, type MeetEvent } from '@cashew/shared';
import { ApiError } from '../../lib/api';
import { MeetSignaling, type EventSourceLike, type SignalingState } from './signaling';
import { ID_A, ID_B, ME } from './meetHarness';

class FakeSource implements EventSourceLike {
  readyState = 0;
  onopen: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  closed = false;
  private listeners = new Map<string, Array<(e: { data: string }) => void>>();
  constructor(readonly url: string) {}
  addEventListener(type: string, fn: (e: { data: string }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  // test controls
  emit(type: string, data: unknown) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: typeof data === 'string' ? data : JSON.stringify(data) });
  }
}

const offer = { kind: 'description', type: 'offer', sdp: 'v=0' } as const;
const cand = (n: number) => ({ kind: 'candidate', candidate: `candidate:${n}`, sdpMid: '0', sdpMLineIndex: 0 }) as const;

let source: FakeSource;
const setup = (over: { signals?: ReturnType<typeof vi.fn>; heartbeat?: ReturnType<typeof vi.fn> } = {}) => {
  const events: MeetEvent[] = [];
  const states: SignalingState[] = [];
  const signals = over.signals ?? vi.fn(async () => ({ ok: true as const }));
  const heartbeat = over.heartbeat ?? vi.fn(async () => ({ ok: true as const }));
  const s = new MeetSignaling({
    peerId: ME,
    api: { signals, heartbeat, eventsUrl: (id: string) => `/api/admin/meet/peers/${id}/events` } as never,
    onEvent: (e) => events.push(e),
    onState: (st) => states.push(st),
    open: (url) => (source = new FakeSource(url)),
    flushMs: 50,
    heartbeatMs: 1000,
  });
  s.start();
  return { s, events, states, signals, heartbeat };
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('the stream', () => {
  it('opens the stream of this place and follows its state', () => {
    const { states } = setup();
    expect(source.url).toBe(`/api/admin/meet/peers/${ME}/events`);
    expect(states).toEqual(['connecting']);
    source.onopen!({});
    expect(states.at(-1)).toBe('open');
    source.readyState = 0; // the browser is retrying
    source.onerror!({});
    expect(states.at(-1)).toBe('reconnecting');
    source.onopen!({});
    expect(states.at(-1)).toBe('open');
  });

  it('hands over each event once it matches the shared schema, and drops what does not', () => {
    const { events } = setup();
    source.emit('peer_joined', {
      peer: {
        peerId: ID_A,
        name: 'Ana',
        kind: 'guest',
        moderator: false,
        canUpload: false,
        state: { audio: true, video: false, screen: false },
      },
    });
    source.emit('locks', { locks: { all: ['audio'], peers: { [ID_A]: ['chat'] } } });
    source.emit('chat', { message: { id: 1, from: ID_A, name: 'Ana', text: 'hello', at: '2026-12-02T10:00:00.000Z', file: null } });
    source.emit('chat', {
      message: {
        id: 2,
        from: ID_A,
        name: 'Ana',
        text: '',
        at: '2026-12-02T10:00:00.000Z',
        file: { id: 'f'.repeat(32), name: 'plan.pdf', size: 10 },
      },
    });
    source.emit('peer_files', { peerId: ID_A, canUpload: true });
    source.emit('peer_left', { peerId: ID_A });
    source.emit('peer_state', { peerId: ID_A, state: { audio: false, video: false, screen: false } });
    source.emit('signal', { from: ID_A, signal: offer });
    expect(events.map((e) => e.event)).toEqual(['peer_joined', 'locks', 'chat', 'chat', 'peer_files', 'peer_left', 'peer_state', 'signal']);
    source.emit('signal', { from: 'not-an-id', signal: offer });
    source.emit('signal', { from: ID_A, signal: { kind: 'script', src: 'x' } });
    source.emit('peer_left', 'not json');
    source.emit('peer_joined', { peer: { peerId: ID_A } });
    source.emit('peer_joined', {
      peer: {
        peerId: ID_A,
        name: 'Ana',
        kind: 'robot',
        moderator: false,
        canUpload: false,
        state: { audio: true, video: false, screen: false },
      },
    });
    source.emit('locks', { locks: { all: ['nuke'], peers: {} } });
    source.emit('locks', { locks: { all: [], peers: { 'not-an-id': ['audio'] } } });
    source.emit('chat', { message: { id: 0, from: ID_A, name: 'Ana', text: 'x', at: 'nope', file: null } });
    source.emit('chat', { message: { id: 3, from: ID_A, name: 'Ana', text: '', at: '2026-12-02T10:00:00.000Z' } }); // no `file` at all
    source.emit('chat', {
      message: {
        id: 4,
        from: ID_A,
        name: 'Ana',
        text: '',
        at: '2026-12-02T10:00:00.000Z',
        file: { id: '../../etc/passwd', name: 'x.pdf', size: 1 },
      },
    }); // an id that is not one
    source.emit('peer_files', { peerId: 'not-an-id', canUpload: true });
    source.emit('peer_files', { peerId: ID_A, canUpload: 'yes' });
    expect(events).toHaveLength(8);
  });

  it('the server closing the call is final: the stream is closed so the browser does not reconnect', () => {
    const { events, states } = setup();
    source.emit('closed', { reason: 'ended' });
    expect(source.closed).toBe(true);
    expect(events.at(-1)).toEqual({ event: 'closed', data: { reason: 'ended' } });
    expect(states.at(-1)).toBe('closed');
  });

  it('a stream the server refuses (the place is gone) ends it; a transient error does not', () => {
    const { states } = setup();
    source.readyState = 2;
    source.onerror!({});
    expect(states.at(-1)).toBe('closed');
  });

  it('says it is still there on a timer, and a failed beat is no reason to stop', async () => {
    const heartbeat = vi.fn(async () => {
      throw new Error('offline');
    });
    const { s } = setup({ heartbeat });
    await vi.advanceTimersByTimeAsync(3100);
    expect(heartbeat).toHaveBeenCalledTimes(3);
    expect(heartbeat).toHaveBeenCalledWith(ME);
    s.stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(heartbeat).toHaveBeenCalledTimes(3);
    expect(source.closed).toBe(true);
  });
});

describe('what is sent', () => {
  it('a description goes at once; candidates wait a moment and travel together, in order', async () => {
    const { s, signals } = setup();
    s.send(ID_A, cand(1));
    s.send(ID_A, cand(2));
    s.send(ID_B, cand(3));
    await vi.advanceTimersByTimeAsync(10);
    expect(signals).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    expect(signals).toHaveBeenCalledTimes(1);
    expect((signals.mock.calls[0] as unknown[])[1]).toEqual([
      { to: ID_A, signal: cand(1) },
      { to: ID_A, signal: cand(2) },
      { to: ID_B, signal: cand(3) },
    ]);
    s.send(ID_A, offer);
    await vi.advanceTimersByTimeAsync(0);
    expect(signals).toHaveBeenCalledTimes(2);
  });

  it('a description is never overtaken by what was queued before it', async () => {
    const { s, signals } = setup();
    s.send(ID_A, cand(1));
    s.send(ID_A, offer);
    await vi.advanceTimersByTimeAsync(0);
    expect((signals.mock.calls[0] as unknown[])[1]).toEqual([
      { to: ID_A, signal: cand(1) },
      { to: ID_A, signal: offer },
    ]);
  });

  it('never more than the server accepts in one request', async () => {
    const { s, signals } = setup();
    const n = MEET_LIMITS.maxSignalBatch * 2 + 3;
    for (let i = 0; i < n; i++) s.send(ID_A, cand(i));
    await vi.advanceTimersByTimeAsync(100);
    const sizes = signals.mock.calls.map((c) => (c as unknown[][])[1]!.length);
    expect(sizes).toEqual([MEET_LIMITS.maxSignalBatch, MEET_LIMITS.maxSignalBatch, 3]);
  });

  it('tries again after a network failure, and gives the call up after three', async () => {
    const signals = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(0, 'network_error', 'x'))
      .mockResolvedValue({ ok: true });
    const a = setup({ signals });
    a.s.send(ID_A, offer);
    await vi.advanceTimersByTimeAsync(2000);
    expect(signals).toHaveBeenCalledTimes(2);
    expect(a.states.at(-1)).not.toBe('closed');

    const dead = vi.fn().mockRejectedValue(new ApiError(0, 'network_error', 'x'));
    const b = setup({ signals: dead });
    b.s.send(ID_A, offer);
    await vi.advanceTimersByTimeAsync(5000);
    expect(dead).toHaveBeenCalledTimes(3);
    expect(b.states.at(-1)).toBe('closed');
  });

  it('a 404 or a 401 means the place or the session is gone: nothing is retried', async () => {
    for (const status of [404, 401]) {
      const signals = vi.fn().mockRejectedValue(new ApiError(status, status === 404 ? 'not_found' : 'unauthorized', 'x'));
      const { s, states } = setup({ signals });
      s.send(ID_A, offer);
      await vi.advanceTimersByTimeAsync(2000);
      expect(signals).toHaveBeenCalledTimes(1);
      expect(states.at(-1)).toBe('closed');
    }
  });

  it('sends nothing after it is stopped', async () => {
    const { s, signals } = setup();
    s.send(ID_A, cand(1));
    s.stop();
    s.send(ID_A, offer);
    await vi.advanceTimersByTimeAsync(500);
    expect(signals).not.toHaveBeenCalled();
  });
});
