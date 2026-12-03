import { MEET_EVENTS, MEET_LIMITS, MeetEventSchemas, type MeetEvent, type MeetSignal } from '@cashew/shared';
import { isApiError } from '../../lib/api';
import type { MeetCalls } from './api';

/**
 * The line to the server (ADR-0038): one event stream in (Server-Sent Events: the browser reconnects by itself and the server replays what was missed) and small
 * POSTs out. Handshake messages are queued and sent in order, a few at a time (a call produces dozens of them in the first second); everything the server
 * sends is checked against the shared schemas, and what does not fit is dropped.
 */
export type SignalingState = 'connecting' | 'open' | 'reconnecting' | 'closed';

/** The part of `EventSource` that is used (a test hands in a fake). */
export interface EventSourceLike {
  readonly readyState: number;
  onopen: ((e: unknown) => void) | null;
  onerror: ((e: unknown) => void) | null;
  addEventListener(type: string, listener: (e: { data: string }) => void): void;
  close(): void;
}
const CLOSED = 2;

export interface SignalingOptions {
  peerId: string;
  api: Pick<MeetCalls, 'signals' | 'heartbeat' | 'eventsUrl'>;
  onEvent: (e: MeetEvent) => void;
  onState: (s: SignalingState) => void;
  open?: (url: string) => EventSourceLike;
  /** How long candidates wait to be sent together. */
  flushMs?: number;
  heartbeatMs?: number;
}

export class MeetSignaling {
  private es: EventSourceLike | null = null;
  private queue: Array<{ to: string; signal: MeetSignal }> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;
  private sending: Promise<void> = Promise.resolve();
  private stopped = false;
  private failures = 0;

  constructor(private readonly o: SignalingOptions) {}

  start(): void {
    this.o.onState('connecting');
    const es = (this.o.open ?? ((u) => new EventSource(u) as unknown as EventSourceLike))(this.o.api.eventsUrl(this.o.peerId));
    this.es = es;
    es.onopen = () => {
      this.failures = 0;
      this.o.onState('open');
    };
    es.onerror = () => {
      if (this.stopped) return;
      if (es.readyState === CLOSED)
        this.finish(); // the server refused the stream: the place is gone, the browser will not retry
      else this.o.onState('reconnecting');
    };
    for (const name of MEET_EVENTS)
      es.addEventListener(name, (m) => {
        let json: unknown;
        try {
          json = JSON.parse(m.data);
        } catch {
          return;
        }
        const parsed = MeetEventSchemas[name].safeParse(json);
        if (!parsed.success) return;
        const event = { event: name, data: parsed.data } as MeetEvent;
        if (name === 'closed') this.finish(); // the server ended it: no reconnecting (the browser would try)
        this.o.onEvent(event);
      });
    this.beat = setInterval(
      () => void this.o.api.heartbeat(this.o.peerId).catch(() => undefined),
      this.o.heartbeatMs ?? MEET_LIMITS.heartbeatSeconds * 1000,
    );
  }

  /** A description goes at once; candidates wait a moment so that several travel in one request. Order is kept. */
  send(to: string, signal: MeetSignal): void {
    if (this.stopped) return;
    this.queue.push({ to, signal });
    if (signal.kind === 'description') this.flush();
    else this.timer ??= setTimeout(() => this.flush(), this.o.flushMs ?? 80);
  }

  stop(): void {
    this.stopped = true;
    this.cleanup();
  }

  private finish(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.cleanup();
    this.o.onState('closed');
  }

  private cleanup(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.beat) clearInterval(this.beat);
    this.timer = this.beat = null;
    this.es?.close();
    this.es = null;
    this.queue = [];
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.sending = this.sending.then(async () => {
      while (this.queue.length && !this.stopped) {
        const batch = this.queue.splice(0, MEET_LIMITS.maxSignalBatch);
        try {
          await this.o.api.signals(this.o.peerId, batch);
          this.failures = 0;
        } catch (e) {
          if (isApiError(e) && (e.status === 404 || e.status === 401)) return this.finish(); // the place is gone, or the session ended
          if (++this.failures >= 3) return this.finish(); // the server cannot be reached: the call cannot be set up
          this.queue.unshift(...batch);
          await new Promise((r) => setTimeout(r, 300 * this.failures));
        }
      }
    });
  }
}
