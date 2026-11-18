import { vi } from 'vitest';
import type { FaceSessionDto } from '@cashew/shared';

/**
 * Test doubles for the browser's camera, recorder and XMLHttpRequest, shared by the capture page's tests. jsdom has none of them.
 * (Not shipped: only the tests import this file.)
 */
export const TOKEN = 'k'.repeat(43);

export const faceSession = (over: Partial<FaceSessionDto> = {}): FaceSessionDto => ({
  expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
  steps: ['left', 'right', 'smile'],
  stepSeconds: 4,
  maxVideoBytes: 20 * 1024 * 1024,
  maxDurationSeconds: 30,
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
