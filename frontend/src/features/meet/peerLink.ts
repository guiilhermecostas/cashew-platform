import type { MeetIceServerDto, MeetSignal } from '@cashew/shared';

/**
 * One connection to one other person (ADR-0038), made of the browser's own `RTCPeerConnection`: the audio and the video go straight between the two
 * browsers, encrypted (DTLS-SRTP); the server only carries the handshake.
 *
 * The person who arrives CALLS everybody already there (so two people never call each other at once); the others ANSWER. Even so the handshake is written
 * the way the specification recommends ("perfect negotiation"), so a call that has to restart its network path never deadlocks if both sides try together.
 * Turning the camera, the microphone or the screen on and off swaps the track in the sender: it never renegotiates, so nothing flickers.
 */
export type LinkState = 'connecting' | 'connected' | 'failed' | 'closed';
export type TrackKind = 'audio' | 'video';

export interface PeerLinkOptions {
  iceServers: MeetIceServerDto[];
  /** The one that is called by the other when they collide gives way (any fixed rule both sides agree on will do). */
  polite: boolean;
  tracks: () => Record<TrackKind, MediaStreamTrack | null>;
  send: (s: MeetSignal) => void;
  onStream: (s: MediaStream) => void;
  onState: (s: LinkState) => void;
  create?: (cfg: RTCConfiguration) => RTCPeerConnection;
  makeStream?: () => MediaStream;
}

const MAX_RESTARTS = 2;

export class PeerLink {
  private pc: RTCPeerConnection;
  private remote: MediaStream;
  private makingOffer = false;
  private ignoreOffer = false;
  private restarts = 0;
  private closed = false;
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly o: PeerLinkOptions) {
    this.pc = (o.create ?? ((c) => new RTCPeerConnection(c)))({ iceServers: o.iceServers, bundlePolicy: 'max-bundle' });
    this.remote = (o.makeStream ?? (() => new MediaStream()))();
    const pc = this.pc;
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      o.send({
        kind: 'candidate',
        candidate: e.candidate.candidate,
        sdpMid: e.candidate.sdpMid ?? null,
        sdpMLineIndex: e.candidate.sdpMLineIndex ?? null,
        usernameFragment: e.candidate.usernameFragment ?? null,
      });
    };
    pc.ontrack = (e) => {
      if (!this.remote.getTracks().includes(e.track)) this.remote.addTrack(e.track);
      o.onStream(this.remote);
    };
    pc.onconnectionstatechange = () => this.onConnection();
    pc.onnegotiationneeded = () => void this.offer();
  }

  /** The caller's side: one audio and one video line, both ways, with whatever is on now. */
  call(): void {
    const t = this.o.tracks();
    for (const kind of ['audio', 'video'] as const) this.pc.addTransceiver(t[kind] ?? kind, { direction: 'sendrecv' });
  }

  /** What arrived from the other person. Handled one at a time, in the order received. */
  handle(signal: MeetSignal): Promise<void> {
    this.chain = this.chain.then(() => this.process(signal)).catch(() => undefined);
    return this.chain;
  }

  /** Puts a track (or nothing) on the audio or the video line. */
  async replace(kind: TrackKind, track: MediaStreamTrack | null): Promise<void> {
    const t = this.pc.getTransceivers().find((x) => x.receiver.track.kind === kind);
    if (t) await t.sender.replaceTrack(track).catch(() => undefined);
  }

  /** Caps what is sent so that a call of several people stays smooth (best effort: not every browser lets it be set). */
  async limitVideo(bitsPerSecond: number): Promise<void> {
    const sender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!sender) return;
    try {
      const p = sender.getParameters();
      if (!p.encodings?.length) p.encodings = [{}];
      p.encodings[0]!.maxBitrate = bitsPerSecond;
      await sender.setParameters(p);
    } catch {
      /* the browser keeps its own rate */
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const pc = this.pc;
    pc.onicecandidate = pc.ontrack = pc.onconnectionstatechange = pc.onnegotiationneeded = null;
    try {
      pc.close();
    } catch {
      /* already closed */
    }
    this.o.onState('closed');
  }

  // ── the handshake ─────────────────────────────────────────────────────────
  private async offer(): Promise<void> {
    if (this.closed) return;
    try {
      this.makingOffer = true;
      await this.pc.setLocalDescription();
      const d = this.pc.localDescription;
      if (d?.type === 'offer') this.o.send({ kind: 'description', type: 'offer', sdp: d.sdp });
    } catch {
      /* a collision with the other side's offer: theirs wins on one side, and the negotiation restarts by itself */
    } finally {
      this.makingOffer = false;
    }
  }

  private async process(s: MeetSignal): Promise<void> {
    if (this.closed) return;
    const pc = this.pc;
    if (s.kind === 'description') {
      const collision = s.type === 'offer' && (this.makingOffer || pc.signalingState !== 'stable');
      this.ignoreOffer = !this.o.polite && collision;
      if (this.ignoreOffer) return;
      await pc.setRemoteDescription({ type: s.type, sdp: s.sdp });
      if (s.type !== 'offer') return;
      // The lines the offer created answer back only if they are told to send: give them what is on now before answering.
      const t = this.o.tracks();
      for (const x of pc.getTransceivers()) {
        if (x.direction === 'recvonly') x.direction = 'sendrecv';
        await x.sender.replaceTrack(t[x.receiver.track.kind as TrackKind] ?? null).catch(() => undefined);
      }
      await pc.setLocalDescription();
      const d = pc.localDescription;
      if (d?.type === 'answer') this.o.send({ kind: 'description', type: 'answer', sdp: d.sdp });
      return;
    }
    try {
      await pc.addIceCandidate({
        candidate: s.candidate,
        sdpMid: s.sdpMid ?? null,
        sdpMLineIndex: s.sdpMLineIndex ?? null,
        usernameFragment: s.usernameFragment ?? undefined,
      });
    } catch (e) {
      if (!this.ignoreOffer) throw e; // a candidate of an offer we ignored is expected to be refused
    }
  }

  private onConnection(): void {
    const st = this.pc.connectionState;
    if (st === 'connected') {
      this.restarts = 0;
      this.o.onState('connected');
    } else if (st === 'failed') {
      if (this.restarts < MAX_RESTARTS) {
        this.restarts++;
        this.o.onState('connecting');
        this.pc.restartIce(); // asks for a new offer with new network candidates
      } else this.o.onState('failed');
    } else if (st === 'connecting' || st === 'new' || st === 'disconnected') this.o.onState('connecting');
    // 'closed' is reported by close()
  }
}
