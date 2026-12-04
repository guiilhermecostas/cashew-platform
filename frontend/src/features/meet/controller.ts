import {
  NO_LOCKS,
  type MeetCap,
  type MeetChatMessage,
  type MeetCloseReason,
  type MeetEvent,
  type MeetIceServerDto,
  type MeetInviteRequest,
  type MeetInvitedDto,
  type MeetKind,
  type MeetLockRequest,
  type MeetLocks,
  type MeetPeerDto,
  type MeetRoomDto,
  type MeetSignal,
  type MeetState,
  MEET_LIMITS,
} from '@cashew/shared';
import { isApiError } from '../../lib/api';
import type { MeetCalls } from './api';
import { localDeviceStore, listDevices, NO_CHOICE, NO_DEVICES, type DeviceChoice, type DeviceList, type DeviceStore } from './devices';
import { canShareScreen, openLocalMedia, openScreen, stopTrack, type LocalMedia, type MediaProblem } from './media';
import { PeerLink, type LinkState, type PeerLinkOptions, type TrackKind } from './peerLink';
import { MeetSignaling, type SignalingOptions, type SignalingState } from './signaling';

/**
 * Everything a person does in Meet, as one object with no React in it (ADR-0038, ADR-0039): the lobby, joining, the connections to the others, the
 * microphone, the camera, the screen, the chat, the locks, the invitations, leaving. The page only draws what `getSnapshot()` says and calls these methods, so
 * the whole thing is tested with fake devices and a fake network. The same controller serves a member of the console and an invited platform user: the door
 * (`MeetCalls`) is what differs.
 */
export type Phase = 'home' | 'lobby' | 'joining' | 'live';
/** Why a call ended for somebody who did not choose to leave. */
export type EndReason = MeetCloseReason | 'lost';

export interface Participant {
  peerId: string;
  name: string;
  kind: MeetKind;
  /** Full access: never locked, may lock others. */
  moderator: boolean;
  /** May share files in the chat (an administrator always; anybody else while an administrator allows it). */
  canUpload: boolean;
  /** What a moderator locked for this person (what is locked for everybody included). */
  locked: MeetCap[];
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
  /** Your own microphone, for the level meter only: it is never played back and never leaves the browser. */
  micStream: MediaStream | null;
  /** Every microphone, speaker and camera there is, and the ones in use (the person's pick, or what the system gave). */
  devices: DeviceList;
  choice: DeviceChoice;
  /** Asking for the devices. */
  preparing: boolean;
  problems: LocalMedia['problems'];
  canShareScreen: boolean;
  participants: Participant[];
  /** The line to the server dropped and is coming back. The call itself goes on. */
  reconnecting: boolean;
  /** Set when the call was ended for the person (not by them), and the code of the meeting that ended (so a link to ANOTHER meeting is not mistaken for it). */
  endedBy: EndReason | null;
  endedCode: string | null;
  /** The last refusal of "join" (full, gone…), already in the person's language. */
  error: string | null;
  /** Your own place in the call (null before joining): what the chat marks as yours. */
  selfId: string | null;
  /** Who you are in the call (null before joining). */
  self: { kind: MeetKind; moderator: boolean; canUpload: boolean } | null;
  locks: MeetLocks;
  /** What is locked for YOU: the microphone, camera, screen or chat you cannot use until a moderator unlocks it. */
  myLocks: MeetCap[];
  /** The chat, oldest first (the latest 100), and how many messages arrived while it was closed. */
  chat: MeetChatMessage[];
  unread: number;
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
  api: MeetCalls;
  openMedia: typeof openLocalMedia;
  openScreen: typeof openScreen;
  canShareScreen: () => boolean;
  signaling: (o: SignalingOptions) => SignalingLike;
  link: (remoteId: string, o: PeerLinkOptions) => LinkLike;
  stream: (tracks: MediaStreamTrack[]) => MediaStream;
  /** The devices there are, and the pick this browser remembers. */
  devices: { list: () => Promise<DeviceList>; store: DeviceStore };
}
export const defaultDeps = (api: MeetCalls): MeetingDeps => ({
  api,
  openMedia: openLocalMedia,
  openScreen,
  canShareScreen: () => canShareScreen(),
  signaling: (o) => new MeetSignaling(o),
  link: (_remoteId, o) => new PeerLink(o),
  stream: (tracks) => new MediaStream(tracks),
  devices: { list: () => listDevices(), store: localDeviceStore() },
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
  micStream: null,
  devices: NO_DEVICES,
  choice: NO_CHOICE,
  preparing: false,
  problems: {},
  canShareScreen: false,
  participants: [],
  reconnecting: false,
  endedBy: null,
  endedCode: null,
  error: null,
  selfId: null,
  self: null,
  locks: NO_LOCKS,
  myLocks: [],
  chat: [],
  unread: 0,
};
/** The most each person sends, by how many others are in the call: everybody sends to everybody, so the more people, the lighter each picture. */
export const videoBitrateFor = (others: number): number =>
  others <= 1 ? 1_500_000 : others <= 3 ? 800_000 : others <= 6 ? 450_000 : 250_000;

/** What is locked for one person: for everybody, plus for them. A moderator is never locked. */
export const capsFor = (locks: MeetLocks, peerId: string, moderator: boolean): MeetCap[] =>
  moderator ? [] : [...new Set([...locks.all, ...(locks.peers[peerId] ?? [])])];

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

  private chatOpen = false;

  constructor(private readonly deps: MeetingDeps) {
    this.snap = { ...IDLE, canShareScreen: deps.canShareScreen(), choice: deps.devices.store.load() };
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
    this.set({ phase: 'lobby', code, error: null, endedBy: null, endedCode: null });
    void this.prepare();
  }

  async prepare(): Promise<void> {
    if (this.snap.preparing || this.audio || this.camera) return;
    const gen = this.generation;
    this.set({ preparing: true });
    const { audioInput, videoInput } = this.snap.choice;
    const m = await this.deps.openMedia({ audio: true, video: true, audioInput, videoInput });
    if (gen !== this.generation) {
      stopTrack(m.audio);
      stopTrack(m.video);
      return;
    }
    this.audio = m.audio;
    this.camera = m.video;
    this.set({ preparing: false, mic: !!m.audio, cam: !!m.video, problems: m.problems, choice: this.inUse() });
    this.refreshLocal();
    this.refreshMic();
    await this.refreshDevices(); // the names are known only now that the person allowed the devices
  }

  /** The notice of a call that ended for the person was read. */
  dismissEnded(): void {
    if (this.snap.endedBy) this.set({ endedBy: null, endedCode: null });
  }

  /** Back to the start without joining: the devices are let go. */
  closeLobby(): void {
    if (this.snap.phase !== 'lobby') return;
    this.teardown();
    this.set(this.idle());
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
      selfId: joined.peerId,
      self: joined.self,
      locks: joined.locks,
      myLocks: capsFor(joined.locks, joined.peerId, joined.self.moderator),
      chat: joined.chat,
      unread: 0,
      participants: joined.peers.map((p) => this.participantOf(p, joined.locks)),
    });
    this.signaling = this.deps.signaling({
      peerId: joined.peerId,
      api: this.deps.api,
      onEvent: (e) => this.onEvent(e),
      onState: (s) => this.onSignaling(s),
    });
    this.signaling.start();
    for (const p of joined.peers) this.open(p.peerId, true); // the newcomer calls everybody already there
    await this.applyMyLocks(); // a meeting that was locked before: what the person had on in the lobby goes off
    this.announce();
  }

  leave(): void {
    const id = this.peerId;
    if (id) void this.deps.api.leave(id).catch(() => undefined);
    this.stopCall();
  }

  /** Only for whoever started the meeting, or anybody with full access. */
  endForEveryone(): void {
    const id = this.peerId;
    if (id) void this.deps.api.end(id).catch(() => undefined);
    this.stopCall();
  }

  /** The page is going away (tab closed): tell the server now, before the browser cancels the request. */
  pageHidden(): void {
    if (this.peerId) this.deps.api.leaveOnUnload(this.peerId);
  }

  /** The console is closing for good (signed out): everything stops. */
  dispose(): void {
    this.listeners.clear();
    this.leave();
    this.teardown();
  }

  // ── the microphone, the camera, the screen ────────────────────────────────
  async toggleMic(): Promise<void> {
    if (this.isLocked('audio')) return; // only a moderator can lift a lock
    if (!this.audio) {
      const m = await this.deps.openMedia({ audio: true, video: false, audioInput: this.snap.choice.audioInput });
      if (!m.audio) return void this.set({ problems: { ...this.snap.problems, ...m.problems } });
      this.audio = m.audio;
      this.set({ mic: true, problems: without(this.snap.problems, 'audio'), choice: this.inUse() });
      this.refreshMic();
      await this.replaceAll('audio', this.audio);
    } else {
      this.audio.enabled = !this.audio.enabled;
      this.set({ mic: this.audio.enabled });
    }
    this.announce();
  }

  async toggleCam(): Promise<void> {
    if (this.isLocked('video')) return;
    if (this.camera) {
      stopTrack(this.camera); // the camera's light goes off, not only the picture
      this.camera = null;
      this.set({ cam: false });
    } else {
      const m = await this.deps.openMedia({ audio: false, video: true, videoInput: this.snap.choice.videoInput });
      if (!m.video) return void this.set({ problems: { ...this.snap.problems, ...m.problems } });
      this.camera = m.video;
      this.set({ cam: true, problems: without(this.snap.problems, 'video'), choice: this.inUse() });
    }
    this.refreshLocal();
    if (!this.display) await this.replaceAll('video', this.camera);
    this.announce();
  }

  // ── which devices ─────────────────────────────────────────────────────────
  /** Reads the devices there are now (called when the settings open, and whenever a device is plugged in or out). */
  async refreshDevices(): Promise<void> {
    const gen = this.generation;
    const devices = await this.deps.devices.list();
    if (gen !== this.generation) return;
    const { audioOutput } = this.snap.choice;
    // A speaker that is gone (a headset switched off) is let go of here, not in storage: it is used again when it comes back.
    const gone = !!audioOutput && devices.audioOutputs.length > 0 && !devices.audioOutputs.some((d) => d.id === audioOutput);
    this.set({ devices, ...(gone ? { choice: { ...this.snap.choice, audioOutput: null } } : {}) });
  }

  /** Switches to another microphone without leaving: the new one replaces the old on every line, and a muted person stays muted. `null` = the system's. */
  async chooseMicrophone(id: string | null): Promise<void> {
    if (this.isLocked('audio')) return;
    const gen = this.generation;
    const m = await this.deps.openMedia({ audio: true, video: false, audioInput: id });
    if (gen !== this.generation) return void stopTrack(m.audio);
    if (!m.audio) return void this.set({ problems: { ...this.snap.problems, ...m.problems } }); // the old one keeps working
    const old = this.audio;
    m.audio.enabled = old ? old.enabled : true;
    this.audio = m.audio;
    this.remember({ audioInput: id });
    this.set({
      mic: m.audio.enabled,
      problems: without(this.snap.problems, 'audio'),
      choice: { ...this.inUse(), audioInput: this.inUse().audioInput ?? id },
    });
    this.refreshMic();
    await this.replaceAll('audio', m.audio);
    stopTrack(old);
    this.announce();
  }

  /** Switches to another camera. With the camera off it is only remembered: it is used the next time the camera is turned on. */
  async chooseCamera(id: string | null): Promise<void> {
    this.remember({ videoInput: id });
    if (!this.camera || this.isLocked('video')) return void this.set({ choice: { ...this.snap.choice, videoInput: id } });
    const gen = this.generation;
    const m = await this.deps.openMedia({ audio: false, video: true, videoInput: id });
    if (gen !== this.generation) return void stopTrack(m.video);
    if (!m.video) return void this.set({ problems: { ...this.snap.problems, ...m.problems } });
    const old = this.camera;
    this.camera = m.video;
    this.set({ problems: without(this.snap.problems, 'video'), choice: { ...this.inUse(), videoInput: this.inUse().videoInput ?? id } });
    this.refreshLocal();
    if (!this.display) await this.replaceAll('video', m.video);
    stopTrack(old);
  }

  /** Where the others are heard (the page plays their voices there). `null` = the system's. */
  chooseSpeaker(id: string | null): void {
    this.remember({ audioOutput: id });
    this.set({ choice: { ...this.snap.choice, audioOutput: id } });
  }

  /** The devices as they are in use now: what the browser actually opened (it can differ from what was asked), else what was asked. */
  private inUse(): DeviceChoice {
    const id = (t: MediaStreamTrack | null) => {
      const v = t?.getSettings?.().deviceId;
      return typeof v === 'string' && v ? v : null;
    };
    return {
      audioInput: this.audio ? (id(this.audio) ?? this.snap.choice.audioInput) : this.snap.choice.audioInput,
      audioOutput: this.snap.choice.audioOutput,
      videoInput: this.camera ? (id(this.camera) ?? this.snap.choice.videoInput) : this.snap.choice.videoInput,
    };
  }

  /** Keeps what the person picked in this browser (only what they picked, not what the system happened to give). */
  private remember(patch: Partial<DeviceChoice>): void {
    this.deps.devices.store.save({ ...this.deps.devices.store.load(), ...patch });
  }

  private refreshMic(): void {
    this.set({ micStream: this.audio ? this.deps.stream([this.audio]) : null });
  }

  async toggleScreen(): Promise<void> {
    if (this.display) return this.stopScreen();
    if (this.isLocked('screen')) return;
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
        this.set({ participants: [...this.snap.participants, this.participantOf(p, this.snap.locks)] });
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
      case 'peer_files':
        this.onFilesAllowed(e.data.peerId, e.data.canUpload);
        return;
      case 'locks':
        void this.onLocks(e.data.locks);
        return;
      case 'chat':
        this.onChat(e.data.message);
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
    this.set({
      participants: this.snap.participants.map((p) => {
        if (p.peerId !== peerId) return p;
        const next = { ...p, ...patch };
        this.enforceReceive(next);
        return next;
      }),
    });
  }

  private participantOf(p: MeetPeerDto, locks: MeetLocks): Participant {
    return {
      peerId: p.peerId,
      name: p.name,
      kind: p.kind,
      moderator: p.moderator,
      canUpload: p.canUpload,
      locked: capsFor(locks, p.peerId, p.moderator),
      state: p.state,
      stream: null,
      connection: 'connecting',
    };
  }

  // ── locks (a moderator takes the microphone, camera, screen or chat away) ─
  private isLocked(cap: MeetCap): boolean {
    return this.snap.myLocks.includes(cap);
  }

  private async onLocks(locks: MeetLocks): Promise<void> {
    const me = this.snap.self;
    this.set({
      locks,
      myLocks: me && this.peerId ? capsFor(locks, this.peerId, me.moderator) : [],
      participants: this.snap.participants.map((p) => {
        const next = { ...p, locked: capsFor(locks, p.peerId, p.moderator) };
        this.enforceReceive(next);
        return next;
      }),
    });
    await this.applyMyLocks();
  }

  /** What is locked for the person turns off at once, here: the microphone is muted, the camera is let go, the screen stops. (The server also shows it as off to the others.) */
  private async applyMyLocks(): Promise<void> {
    const mine = this.snap.myLocks;
    if (mine.length === 0) return;
    let changed = false;
    if (mine.includes('audio') && this.audio?.enabled) {
      this.audio.enabled = false;
      this.set({ mic: false });
      changed = true;
    }
    if (mine.includes('video') && this.camera) {
      stopTrack(this.camera);
      this.camera = null;
      this.set({ cam: false });
      this.refreshLocal();
      if (!this.display) await this.replaceAll('video', null);
      changed = true;
    }
    if (mine.includes('screen') && this.display) {
      await this.stopScreen(); // announces by itself
      return;
    }
    if (changed) this.announce();
  }

  /**
   * What comes in from somebody locked is turned off on this side too (a page that was changed to keep sending would still not be heard or seen here):
   * the track of what is locked is disabled. The video line carries the camera or the screen, whichever that person shows.
   */
  private enforceReceive(p: Participant): void {
    const s = p.stream;
    if (!s) return;
    for (const t of s.getAudioTracks?.() ?? []) t.enabled = !p.locked.includes('audio');
    for (const t of s.getVideoTracks?.() ?? []) t.enabled = !p.locked.includes(p.state.screen ? 'screen' : 'video');
  }

  /** A moderator locks or unlocks `caps` for everybody or for one person. Returns the reason it did not work, or null. */
  async lock(target: MeetLockRequest['target'], caps: MeetCap[], locked: boolean): Promise<string | null> {
    return this.ask(() => this.deps.api.lock(this.peerId!, { target, caps, locked }));
  }

  /** A moderator lets platform users in. Returns what was done, or why it was not. */
  async invite(spec: MeetInviteRequest): Promise<{ done: MeetInvitedDto } | { error: string }> {
    if (!this.peerId) return { error: 'You are not in a meeting.' };
    try {
      return { done: await this.deps.api.invite(this.peerId, spec) };
    } catch (e) {
      return { error: isApiError(e) ? e.message : 'We could not send the invitation. Try again.' };
    }
  }

  // ── chat ──────────────────────────────────────────────────────────────────
  private onChat(message: MeetChatMessage): void {
    if (this.snap.chat.some((m) => m.id === message.id)) return; // a replay after a reconnect
    const chat = [...this.snap.chat, message].slice(-MEET_LIMITS.chatHistory);
    const mine = message.from === this.peerId;
    this.set({ chat, unread: this.chatOpen || mine ? this.snap.unread : this.snap.unread + 1 });
  }

  // ── files in the chat (ADR-0043) ──────────────────────────────────────────
  /** Somebody was allowed to share files, or stopped: for somebody else it is shown in the list of people, for the person themselves it is their own button. */
  private onFilesAllowed(peerId: string, canUpload: boolean): void {
    if (peerId === this.peerId) {
      if (this.snap.self) this.set({ self: { ...this.snap.self, canUpload } });
      return;
    }
    this.update(peerId, { canUpload });
  }

  /** An administrator allows (or stops) one person sharing files. Returns the reason it did not work, or null. */
  async allowFiles(target: string, allowed: boolean): Promise<string | null> {
    return this.ask(() => this.deps.api.allowFiles(this.peerId!, { target, allowed }));
  }

  /** Shares a file in the chat. Returns the reason it did not go (not allowed, refused, too big…), or null. `onProgress` gets 0 to 1 while it is sent. */
  async shareFile(file: File, onProgress?: (fraction: number) => void): Promise<string | null> {
    if (!this.snap.self?.canUpload) return 'You cannot share files in this meeting. An administrator can allow it.';
    if (this.isLocked('chat')) return 'The chat is locked for you. An administrator can unlock it.';
    return this.ask(() => this.deps.api.shareFile(this.peerId!, file, onProgress));
  }

  /** Saves a file of the meeting to the person's device. Returns the reason it did not work, or null. */
  async downloadFile(file: { id: string; name: string }): Promise<string | null> {
    return this.ask(() => this.deps.api.downloadFile(this.peerId!, file));
  }

  /** The chat panel was opened or closed: opening it reads everything. */
  setChatOpen(open: boolean): void {
    this.chatOpen = open;
    if (open && this.snap.unread) this.set({ unread: 0 });
  }

  /** Writes one line. Returns the reason it did not go (locked, too fast, gone…), or null. */
  async sendChat(text: string): Promise<string | null> {
    if (this.isLocked('chat')) return 'The chat is locked for you. An administrator can unlock it.';
    return this.ask(() => this.deps.api.chat(this.peerId!, text));
  }

  private async ask(call: () => Promise<unknown>): Promise<string | null> {
    if (!this.peerId) return 'You are not in a meeting.';
    try {
      await call();
      return null;
    } catch (e) {
      return isApiError(e) ? e.message : 'Something went wrong. Try again.';
    }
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
    // A second reason can arrive right after the first (the line drops, then the server says why): the meeting that ended is still the same one.
    const code = this.snap.code ?? this.snap.endedCode;
    this.stopCall({ endedBy: reason, endedCode: code }); // ONE change of state: the page never sees the call gone before it sees why
  }

  private stopCall(patch: Partial<MeetingSnapshot> = {}): void {
    this.teardown();
    this.set({ ...this.idle(), ...patch });
  }

  /** The start again: everything off, but what the person picked (and the list of devices) stays. */
  private idle(): MeetingSnapshot {
    return { ...IDLE, canShareScreen: this.snap.canShareScreen, devices: this.snap.devices, choice: this.snap.choice };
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
    this.chatOpen = false;
  }
}

const without = (p: Partial<Record<'audio' | 'video', MediaProblem>>, k: 'audio' | 'video') => {
  const { [k]: _gone, ...rest } = p;
  return rest;
};
