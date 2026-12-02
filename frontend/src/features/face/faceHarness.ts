import { vi } from 'vitest';
import type { FaceSessionDto } from '@cashew/shared';
import { measureFace, type Measurement } from './check/metrics';
import { mesh } from './check/meshFixture';
import type { FaceDetector } from './check/detector';
import { overrideFaceDetector } from './check/loader';

/**
 * Test doubles for the browser's camera, recorder and XMLHttpRequest, shared by the capture page's tests. jsdom has none of them.
 * (Not shipped: only the tests import this file.)
 */
export const TOKEN = 'k'.repeat(43);

export const faceSession = (over: Partial<FaceSessionDto> = {}): FaceSessionDto => ({
  expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
  steps: ['side_a', 'side_b', 'up', 'down', 'smile'],
  stepTimeoutSeconds: 10,
  purpose: 'kyc',
  maxVideoBytes: 20 * 1024 * 1024,
  maxDurationSeconds: 60,
  mimeTypes: ['video/webm', 'video/mp4'],
  recorded: false,
  ...over,
});

export class FakeTrack {
  stopped = false;
  stop = vi.fn(() => {
    this.stopped = true;
  });
}
export class FakeStream {
  tracks = [new FakeTrack()];
  getTracks = () => this.tracks;
}

export const camera = {
  streams: [] as FakeStream[],
  getUserMedia: vi.fn(),
  /** The next getUserMedia call succeeds / fails. */
  allow() {
    this.getUserMedia.mockImplementation(async () => {
      const s = new FakeStream();
      this.streams.push(s);
      return s;
    });
  },
  deny(name: string) {
    this.getUserMedia.mockRejectedValue(Object.assign(new Error(name), { name }));
  },
};

export class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static supported = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'];
  static isTypeSupported = (m: string) => FakeRecorder.supported.includes(m);
  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  options: MediaRecorderOptions;
  stopCalls = 0;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstart: (() => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(
    public stream: unknown,
    options: MediaRecorderOptions = {},
  ) {
    this.options = options;
    this.mimeType = options.mimeType ?? 'video/webm';
    FakeRecorder.instances.push(this);
  }
  start() {
    this.state = 'recording';
    this.onstart?.();
  }
  stop() {
    this.stopCalls++;
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob([new Uint8Array(2048)], { type: this.mimeType }) });
    this.onstop?.();
  }
}

export class FakeXhr {
  static instances: FakeXhr[] = [];
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: unknown = null;
  withCredentials: boolean | undefined;
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  status = 0;
  responseText = '';
  timeout = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  constructor() {
    FakeXhr.instances.push(this);
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k.toLowerCase()] = v;
  }
  send(body: unknown) {
    this.body = body;
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total });
  }
  respond(status: number, body: unknown = {}) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
  fail() {
    this.onerror?.();
  }
}

/** Installs the doubles (call in `beforeEach`) and resets them. `recorder: false` simulates a browser without MediaRecorder. */
export function installFaceBrowser({ recorder = true, mediaDevices = true }: { recorder?: boolean; mediaDevices?: boolean } = {}) {
  FakeRecorder.instances = [];
  FakeRecorder.supported = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'];
  FakeXhr.instances = [];
  camera.streams = [];
  camera.getUserMedia.mockReset();
  camera.allow();
  if (recorder) vi.stubGlobal('MediaRecorder', FakeRecorder);
  else vi.stubGlobal('MediaRecorder', undefined);
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: mediaDevices ? { getUserMedia: camera.getUserMedia } : undefined,
  });
}

// ── the movement check's detector ─────────────────────────────────────────────────────────────────────────────────
/** A measurement of a face in the given pose (the numbers a real frame would give). */
export const pose = (o: { yaw?: number; pitch?: number; smile?: number; size?: number; cx?: number } = {}): Measurement =>
  measureFace(mesh({ yaw: o.yaw ?? 0, pitch: o.pitch ?? 0.55, size: o.size, cx: o.cx }), o.smile ?? 0)!;
export const POSES = {
  neutral: pose(),
  side: (sign: number) => pose({ yaw: sign * 0.16 }),
  tilt: (sign: number) => pose({ pitch: 0.55 + sign * 0.1 }),
  smile: pose({ smile: 0.85 }),
};

/** The model, played by the test: whatever `current` holds is what "the camera sees" at the next frame (`null` = no face). */
export class ScriptedDetector implements FaceDetector {
  current: Measurement | null = POSES.neutral;
  readonly measure = vi.fn(() => this.current);
  readonly close = vi.fn();
}

/**
 * Hands the page a scripted detector (call in `beforeEach`; the page gets the same one every time it asks). `delay` is how long the model "takes to load" and
 * `fail` makes the loading fail. Also gives the fake <video> the size and state a real one has once it produces frames.
 */
export function installFaceDetector(opts: { fail?: boolean; manual?: boolean } = {}) {
  const detector = new ScriptedDetector();
  let release: () => void = () => {};
  let rejectLoad: (e: Error) => void = () => {};
  const loads = vi.fn(
    () =>
      new Promise<FaceDetector>((resolve, reject) => {
        rejectLoad = reject;
        if (opts.fail) reject(new Error('the model could not be loaded'));
        else if (opts.manual) release = () => resolve(detector);
        else resolve(detector);
      }),
  );
  overrideFaceDetector(loads);
  Object.defineProperty(HTMLVideoElement.prototype, 'readyState', { configurable: true, get: () => 4 });
  // A 3:4 picture is exactly what the stage shows, so the scripted poses reach the check unchanged.
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, get: () => 480 });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, get: () => 640 });
  return { detector, loads, release: () => release(), rejectLoad: (e = new Error('failed')) => rejectLoad(e) };
}
export const removeFaceDetector = () => overrideFaceDetector(null);
