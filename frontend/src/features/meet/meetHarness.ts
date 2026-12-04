import { vi } from 'vitest';
import {
  NO_LOCKS,
  type MeetChatMessage,
  type MeetEvent,
  type MeetJoinedDto,
  type MeetKind,
  type MeetLocks,
  type MeetSignal,
  type MeetState,
} from '@cashew/shared';
import type { MeetCalls } from './api';
import type { LinkLike, MeetingDeps, SignalingLike } from './controller';
import { NO_CHOICE, NO_DEVICES, type DeviceChoice, type DeviceList } from './devices';
import type { LocalMedia } from './media';
import type { PeerLinkOptions } from './peerLink';
import type { SignalingOptions } from './signaling';

/** Fake devices, a fake network and fake connections: what the tests of Meet are built on (no browser, no camera, no server). */

export class FakeTrack {
  enabled = true;
  stopped = false;
  onended: (() => void) | null = null;
  constructor(readonly kind: 'audio' | 'video') {}
  stop() {
    this.stopped = true;
  }
}
export const track = (kind: 'audio' | 'video') => new FakeTrack(kind) as unknown as MediaStreamTrack & FakeTrack;
export class FakeStream {
  constructor(readonly tracks: unknown[] = []) {}
  getTracks() {
    return this.tracks;
  }
}
export const fakeStream = (tracks: unknown[] = []) => new FakeStream(tracks) as unknown as MediaStream;

export const ID_A = 'a'.repeat(32);
export const ID_B = 'b'.repeat(32);
export const ID_C = 'c'.repeat(32);
export const ME = '5'.repeat(32);
export const CODE = 'abcd-efgh-jkmn-pqrs';
const OFF: MeetState = { audio: false, video: false, screen: false };

export const room = (over = {}) => ({
  code: CODE,
  title: 'Daily',
  listed: false,
  createdAt: '2026-12-01T10:00:00.000Z',
  host: 'Ana',
  participants: 1,
  names: ['Ana'],
  full: false,
  ...over,
});
export interface PeerSpec {
  peerId: string;
  name: string;
  state?: MeetState;
  kind?: MeetKind;
  moderator?: boolean;
  canUpload?: boolean;
}
/** A peer as the server describes it (a member of the team who is not an administrator, unless said otherwise). */
export const peerDto = (p: PeerSpec) => ({
  peerId: p.peerId,
  name: p.name,
  kind: p.kind ?? ('staff' as MeetKind),
  moderator: p.moderator ?? false,
  canUpload: p.canUpload ?? p.moderator ?? false,
  state: p.state ?? OFF,
});
export const joined = (peers: PeerSpec[] = [], over: Partial<MeetJoinedDto> = {}): MeetJoinedDto => ({
  peerId: ME,
  room: room() as MeetJoinedDto['room'],
  peers: peers.map(peerDto),
  host: false,
  self: { kind: 'staff', moderator: false, canUpload: false },
  locks: NO_LOCKS,
  chat: [],
  iceServers: [{ urls: ['stun:stun.example.test:3478'] }],
  ...over,
});
export const locks = (over: Partial<MeetLocks> = {}): MeetLocks => ({ all: [], peers: {}, ...over });
export const chatMessage = (over: Partial<MeetChatMessage> = {}): MeetChatMessage => ({
  id: 1,
  from: ID_A,
  name: 'Ana',
  text: 'hello',
  at: '2026-12-02T10:00:00.000Z',
  file: null,
  ...over,
});

export class FakeLink implements LinkLike {
  calls = 0;
  handled: MeetSignal[] = [];
  replaced: Array<[string, unknown]> = [];
  closed = false;
  limits: number[] = [];
  constructor(readonly opts: PeerLinkOptions) {}
  call() {
    this.calls++;
  }
  handle(s: MeetSignal) {
    this.handled.push(s);
    return Promise.resolve();
  }
  replace(kind: string, t: MediaStreamTrack | null) {
    this.replaced.push([kind, t]);
    return Promise.resolve();
  }
  limitVideo(bps: number) {
    this.limits.push(bps);
    return Promise.resolve();
  }
  close() {
    this.closed = true;
  }
}
export class FakeSignaling implements SignalingLike {
  started = false;
  stopped = false;
  sent: Array<{ to: string; signal: MeetSignal }> = [];
  constructor(readonly opts: SignalingOptions) {}
  start() {
    this.started = true;
  }
  send(to: string, signal: MeetSignal) {
    this.sent.push({ to, signal });
  }
  stop() {
    this.stopped = true;
  }
  emit(e: MeetEvent) {
    this.opts.onEvent(e);
  }
}

export interface Rig {
  deps: MeetingDeps;
  api: { [K in keyof MeetCalls]: ReturnType<typeof vi.fn> };
  media: { audio: ReturnType<typeof track>; video: ReturnType<typeof track>; screen: ReturnType<typeof track> };
  openMedia: ReturnType<typeof vi.fn>;
  /** What the browser remembers of the pick, and the list of devices it shows (change `list.current` to plug something in or out). */
  store: { saved: DeviceChoice | null; save: ReturnType<typeof vi.fn> };
  list: { current: DeviceList };
  openScreen: ReturnType<typeof vi.fn>;
  links: Map<string, FakeLink>;
  signaling: () => FakeSignaling;
}

/** A controller's dependencies, all fake. `join` answers with `answer` (a different answer per test). */
export function rig(answer: MeetJoinedDto | Error = joined()): Rig {
  const audio = track('audio');
  const video = track('video');
  const screen = track('video');
  const api = {
    join: vi.fn(async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    }),
    signals: vi.fn(async () => ({ ok: true as const })),
    state: vi.fn(async () => ({ ok: true as const })),
    heartbeat: vi.fn(async () => ({ ok: true as const })),
    leave: vi.fn(async () => ({ ok: true as const })),
    end: vi.fn(async () => ({ ok: true as const })),
    chat: vi.fn(async () => ({ ok: true as const })),
    lock: vi.fn(async () => ({ ok: true as const })),
    allowFiles: vi.fn(async () => ({ ok: true as const })),
    shareFile: vi.fn(async () => undefined),
    downloadFile: vi.fn(async () => undefined),
    invite: vi.fn(async () => ({ all: false, invited: 1, emailed: 1 })),
    eventsUrl: vi.fn((id: string) => `/events/${id}`),
    leaveOnUnload: vi.fn(),
  };
  const openMedia = vi.fn(
    async (want: { audio: boolean; video: boolean; audioInput?: string | null; videoInput?: string | null }): Promise<LocalMedia> => ({
      audio: want.audio ? audio : null,
      video: want.video ? video : null,
      problems: {},
    }),
  );
  const openScreen = vi.fn(async () => screen as MediaStreamTrack | null);
  const links = new Map<string, FakeLink>();
  const list = { current: NO_DEVICES };
  const store: Rig['store'] = { saved: null, save: vi.fn() };
  let signaling: FakeSignaling | null = null;
  const deps: MeetingDeps = {
    api: api as unknown as MeetCalls,
    openMedia: openMedia as unknown as MeetingDeps['openMedia'],
    openScreen: openScreen as unknown as MeetingDeps['openScreen'],
    canShareScreen: () => true,
    signaling: (o) => (signaling = new FakeSignaling(o)),
    link: (remoteId, o) => {
      const l = new FakeLink(o);
      links.set(remoteId, l);
      return l;
    },
    stream: (tracks) => fakeStream(tracks),
    devices: {
      list: async () => list.current,
      store: {
        load: () => store.saved ?? NO_CHOICE,
        save: (c) => {
          store.saved = c;
          store.save(c);
        },
      },
    },
  };
  return { deps, api, media: { audio, video, screen }, openMedia, store, list, openScreen, links, signaling: () => signaling! };
}
