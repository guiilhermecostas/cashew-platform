import type { MeetCloseReason, MeetEvent, MeetIceServerDto, MeetRoomDto, MeetSignal, MeetState } from '@cashew/shared';
import { isApiError } from '../../../lib/api';
import { leaveOnUnload, meetApi, type MeetApi } from './api';
import { canShareScreen, openLocalMedia, openScreen, stopTrack, type LocalMedia, type MediaProblem } from './media';
import { PeerLink, type LinkState, type PeerLinkOptions, type TrackKind } from './peerLink';
import { MeetSignaling, type SignalingOptions, type SignalingState } from './signaling';

/**
 * Everything a person does in Meet, as one object with no React in it (ADR-0038): the lobby, joining, the connections to the others, the microphone, the
 * camera, the screen, leaving. The page only draws what `getSnapshot()` says and calls these methods, so the whole thing is tested with fake devices and a
 * fake network, and the call lives on while the person moves around the console.
 */
export type Phase = 'home' | 'lobby' | 'joining' | 'live';
/** Why a call ended for somebody who did not choose to leave. */
export type EndReason = MeetCloseReason | 'lost';

export interface Participant {
  peerId: string;
  name: string;
  state: MeetState;
  stream: MediaStream | null;
  connection: 'connecting' | 'connected' | 'failed';
}
export interface MeetingSnapshot {
  phase: Phase;
  code: string | null;
  room: MeetRoomDto | null;
  host: boolean;
  /** What is on right now. */
  mic: boolean;
  cam: boolean;
  screen: boolean;
  /** The picture of the person themselves: the screen while it is shared, otherwise the camera. No sound: it is never played back. */
  localStream: MediaStream | null;
  /** Asking for the devices. */
  preparing: boolean;
  problems: LocalMedia['problems'];
  canShareScreen: boolean;
  participants: Participant[];
  /** The line to the server dropped and is coming back. The call itself goes on. */
  reconnecting: boolean;
  /** Set when the call was ended for the person (not by them). */
  endedBy: EndReason | null;
  /** The last refusal of "join" (full, gone…), already in the person's language. */
  error: string | null;
}

export interface SignalingLike {
  start(): void;
  send(to: string, s: MeetSignal): void;
  stop(): void;
}
export interface LinkLike {
  call(): void;
  handle(s: MeetSignal): Promise<void>;
  replace(kind: TrackKind, t: MediaStreamTrack | null): Promise<void>;
  limitVideo(bps: number): Promise<void>;
  close(): void;
}
export interface MeetingDeps {
  api: MeetApi;
  openMedia: typeof openLocalMedia;
  openScreen: typeof openScreen;
  canShareScreen: () => boolean;
  signaling: (o: SignalingOptions) => SignalingLike;
  link: (remoteId: string, o: PeerLinkOptions) => LinkLike;
  stream: (tracks: MediaStreamTrack[]) => MediaStream;
  unload: (peerId: string) => void;
}
export const defaultDeps = (): MeetingDeps => ({
  api: meetApi,
  openMedia: openLocalMedia,
  openScreen,
  canShareScreen: () => canShareScreen(),
  signaling: (o) => new MeetSignaling(o),
  link: (_remoteId, o) => new PeerLink(o),
  stream: (tracks) => new MediaStream(tracks),
  unload: leaveOnUnload,
});

const IDLE: MeetingSnapshot = {
  phase: 'home',
  code: null,
  room: null,
  host: false,
  mic: false,
  cam: false,
  screen: false,
  localStream: null,
  preparing: false,
  problems: {},
  canShareScreen: false,
  participants: [],
  reconnecting: false,
  endedBy: null,
  error: null,
};
/** The most each person sends, by how many others are in the call: everybody sends to everybody, so the more people, the lighter each picture. */
export const videoBitrateFor = (others: number): number => (others <= 1 ? 1_500_000 : others <= 3 ? 800_000 : 450_000);

export class MeetingController {
  private snap: MeetingSnapshot;
  private readonly listeners = new Set<() => void>();
  private audio: MediaStreamTrack | null = null;
  private camera: MediaStreamTrack | null = null;
  private display: MediaStreamTrack | null = null;
  private peerId: string | null = null;
  private ice: MeetIceServerDto[] = [];
  private signaling: SignalingLike | null = null;
  private readonly links = new Map<string, LinkLike>();
  private generation = 0; // changes whenever a call or a lobby is left, so an answer that arrives late is recognised as stale

  constructor(private readonly deps: MeetingDeps = defaultDeps()) {
    this.snap = { ...IDLE, canShareScreen: deps.canShareScreen() };
  }

  // ── what React reads ──────────────────────────────────────────────────────
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  getSnapshot = (): MeetingSnapshot => this.snap;
  private set(patch: Partial<MeetingSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const l of [...this.listeners]) l();
  }

  // ── lobby ─────────────────────────────────────────────────────────────────
  /** Shows the lobby of a meeting: asks for the camera and the microphone so the person sees themselves before joining. */
  openLobby(code: string): void {
    if (this.snap.phase === 'live' || this.snap.phase === 'joining') return;
    if (this.snap.phase === 'lobby' && this.snap.code === code) return;
    this.set({ phase: 'lobby', code, error: null, endedBy: null });
    void this.prepare();
  }

  async prepare(): Promise<void> {
    if (this.snap.preparing || this.audio || this.camera) return;
    const gen = this.generation;
    this.set({ preparing: true });
    const m = await this.deps.openMedia({ audio: true, video: true });
    if (gen !== this.generation) {
      stopTrack(m.audio);
      stopTrack(m.video);
      return;
    }
    this.audio = m.audio;
    this.camera = m.video;
    this.set({ preparing: false, mic: !!m.audio, cam: !!m.video, problems: m.problems });
    this.refreshLocal();
  }

  /** The notice of a call that ended for the person was read. */
  dismissEnded(): void {
    if (this.snap.endedBy) this.set({ endedBy: null });
  }

  /** Back to the start without joining: the devices are let go. */
  closeLobby(): void {
    if (this.snap.phase !== 'lobby') return;
    this.teardown();
    this.set({ ...IDLE, canShareScreen: this.snap.canShareScreen });
  }

  // ── joining and leaving ───────────────────────────────────────────────────
  async join(): Promise<void> {
    const code = this.snap.code;
    if (this.snap.phase !== 'lobby' || !code) return;
    const gen = this.generation;
    this.set({ phase: 'joining', error: null });
    let joined;
    try {
      joined = await this.deps.api.join(code);
    } catch (e) {
      if (gen !== this.generation) return;
      this.set({ phase: 'lobby', error: isApiError(e) ? e.message : 'We could not join the meeting. Try again.' });
      return;
    }
    if (gen !== this.generation) {
      void this.deps.api.leave(joined.peerId).catch(() => undefined); // the person went away while the answer was on its way
      return;
    }
    this.peerId = joined.peerId;
    this.ice = joined.iceServers;
    this.set({
      phase: 'live',
      room: joined.room,
      host: joined.host,
      participants: joined.peers.map((p) => ({
        peerId: p.peerId,
        name: p.name,
        state: p.state,
        stream: null,
        connection: 'connecting' as const,
      })),
    });
    this.signaling = this.deps.signaling({
      peerId: joined.peerId,
      api: this.deps.api,
      onEvent: (e) => this.onEvent(e),
      onState: (s) => this.onSignaling(s),
    });
    this.signaling.start();
    for (const p of joined.peers) this.open(p.peerId, true); // the newcomer calls everybody already there
    this.announce();
  }

  leave(): void {
    const id = this.peerId;
    if (id) void this.deps.api.leave(id).catch(() => undefined);
    this.stopCall();
  }

  /** Only for whoever started the meeting. */
  endForEveryone(): void {
    const id = this.peerId;
    if (id) void this.deps.api.end(id).catch(() => undefined);
    this.stopCall();
  }

  /** The page is going away (tab closed): tell the server now, before the browser cancels the request. */
  pageHidden(): void {
    if (this.peerId) this.deps.unload(this.peerId);
  }

  /** The console is closing for good (signed out): everything stops. */
  dispose(): void {
    this.listeners.clear();
    this.leave();
    this.teardown();
  }

  // ── the microphone, the camera, the screen ────────────────────────────────
  async toggleMic(): Promise<void> {
    if (!this.audio) {
      const m = await this.deps.openMedia({ audio: true, video: false });
      if (!m.audio) return void this.set({ problems: { ...this.snap.problems, ...m.problems } });
      this.audio = m.audio;
      this.set({ mic: true, problems: without(this.snap.problems, 'audio') });
      await this.replaceAll('audio', this.audio);
    } else {
      this.audio.enabled = !this.audio.enabled;
      this.set({ mic: this.audio.enabled });
    }
    this.announce();
  }

  async toggleCam(): Promise<void> {
    if (this.camera) {
      stopTrack(this.camera); // the camera's light goes off, not only the picture
      this.camera = null;
      this.set({ cam: false });
    } else {
      const m = await this.deps.openMedia({ audio: false, video: true });
      if (!m.video) return void this.set({ problems: { ...this.snap.problems, ...m.problems } });
      this.camera = m.video;
      this.set({ cam: true, problems: without(this.snap.problems, 'video') });
    }
    this.refreshLocal();
    if (!this.display) await this.replaceAll('video', this.camera);
    this.announce();
  }

  async toggleScreen(): Promise<void> {
    if (this.display) return this.stopScreen();
    let track: MediaStreamTrack | null;
    try {
      track = await this.deps.openScreen();
    } catch {
      return; // the browser cannot share, or it was refused: the call goes on as it was
    }
    if (!track) return;
    this.display = track;
    track.onended = () => void this.stopScreen(); // the browser's own "stop sharing" button
    this.set({ screen: true });
    this.refreshLocal();
    await this.replaceAll('video', track);
    this.announce();
  }

  private async stopScreen(): Promise<void> {
    if (!this.display) return;
    this.display.onended = null;
    stopTrack(this.display);
    this.display = null;
    this.set({ screen: false });
    this.refreshLocal();
    await this.replaceAll('video', this.camera);
    this.announce();
  }

  // ── events from the server ────────────────────────────────────────────────
  private onEvent(e: MeetEvent): void {
    switch (e.event) {
      case 'peer_joined': {
        const p = e.data.peer;
        if (this.snap.participants.some((x) => x.peerId === p.peerId)) return;
        this.set({
          participants: [
            ...this.snap.participants,
            { peerId: p.peerId, name: p.name, state: p.state, stream: null, connection: 'connecting' },
          ],
        });
        return; // it calls us: the connection starts when its offer arrives
      }
      case 'peer_left':
        this.links.get(e.data.peerId)?.close();
        this.links.delete(e.data.peerId);
        this.set({ participants: this.snap.participants.filter((x) => x.peerId !== e.data.peerId) });
        return;
      case 'peer_state':
        this.update(e.data.peerId, { state: e.data.state });
        return;
      case 'signal': {
        const from = e.data.from;
        if (!this.snap.participants.some((p) => p.peerId === from)) return; // somebody we were never told about
        let link = this.links.get(from) ?? null;
        if (!link) {
          if (e.data.signal.kind !== 'description' || e.data.signal.type !== 'offer') return;
          link = this.open(from, false);
        }
        void link?.handle(e.data.signal);
        return;
      }
      case 'closed':
        this.finish(e.data.reason);
    }
  }

  private onSignaling(s: SignalingState): void {
    if (s === 'open') this.set({ reconnecting: false });
    else if (s === 'reconnecting') this.set({ reconnecting: true });
    else if (s === 'closed' && this.snap.phase === 'live') this.finish('lost');
  }

  // ── connections ───────────────────────────────────────────────────────────
  /** Starts the connection to somebody. A browser that cannot make one (no WebRTC) marks only that person as "could not connect": the rest of the call goes on. */
  private open(remoteId: string, calling: boolean): LinkLike | null {
    try {
      const link = this.link(remoteId);
      if (calling) link.call();
      return link;
    } catch {
      this.links.get(remoteId)?.close();
      this.links.delete(remoteId);
      this.update(remoteId, { connection: 'failed' });
      return null;
    }
  }

  private link(remoteId: string): LinkLike {
    const polite = (this.peerId ?? '') < remoteId;
    const link = this.deps.link(remoteId, {
      iceServers: this.ice,
      polite,
      tracks: () => ({ audio: this.audio, video: this.display ?? this.camera }),
      send: (s) => this.signaling?.send(remoteId, s),
      onStream: (stream) => this.update(remoteId, { stream }),
      onState: (st: LinkState) => {
        if (st === 'closed') return;
        this.update(remoteId, { connection: st === 'connected' ? 'connected' : st === 'failed' ? 'failed' : 'connecting' });
        if (st === 'connected') void link.limitVideo(videoBitrateFor(this.links.size));
      },
    });
    this.links.set(remoteId, link);
    return link;
  }

  private update(peerId: string, patch: Partial<Participant>): void {
    if (!this.snap.participants.some((p) => p.peerId === peerId)) return;
    // A stream is the same object when a track is added to it: a copy of the participant makes the page look again.
    this.set({ participants: this.snap.participants.map((p) => (p.peerId === peerId ? { ...p, ...patch } : p)) });
  }

  private async replaceAll(kind: TrackKind, track: MediaStreamTrack | null): Promise<void> {
    await Promise.all([...this.links.values()].map((l) => l.replace(kind, track)));
  }

  private announce(): void {
    if (!this.peerId) return;
    const { mic, cam, screen } = this.snap;
    void this.deps.api.state(this.peerId, { audio: mic, video: cam, screen }).catch(() => undefined);
  }

  private refreshLocal(): void {
    const shown = this.display ?? this.camera;
    this.set({ localStream: shown ? this.deps.stream([shown]) : null });
  }

  // ── leaving ───────────────────────────────────────────────────────────────
  private finish(reason: EndReason): void {
    this.stopCall();
    this.set({ endedBy: reason });
  }

  private stopCall(): void {
    this.teardown();
    this.set({ ...IDLE, canShareScreen: this.snap.canShareScreen });
  }

  /** Lets go of the line, the connections and every device. */
  private teardown(): void {
    this.generation++;
    this.signaling?.stop();
    this.signaling = null;
    for (const l of this.links.values()) l.close();
    this.links.clear();
    for (const t of [this.audio, this.camera, this.display]) stopTrack(t);
    if (this.display) this.display.onended = null;
    this.audio = this.camera = this.display = null;
    this.peerId = null;
    this.ice = [];
  }
}

const without = (p: Partial<Record<'audio' | 'video', MediaProblem>>, k: 'audio' | 'video') => {
  const { [k]: _gone, ...rest } = p;
  return rest;
};
