import { FACE_LIMITS, FACE_STEPS, FACE_TOKEN_RE, type FaceMeta, type FaceStep } from '@cashew/shared';

/**
 * The pure logic of the guided recording (no DOM, no timers): which instruction is on screen at a given moment, what the recording says about
 * itself (`FaceMeta`, sent to the server so staff can jump to each movement) and which video format the browser should record.
 * Kept apart from the page so it can be tested to the millisecond.
 */

/** Seconds of "look at the camera" before the first movement, so the person is not caught off guard. The video starts here. */
export const LEAD_IN_SECONDS = 2;

const STEP_MS = FACE_LIMITS.stepSeconds * 1000;
const LEAD_MS = LEAD_IN_SECONDS * 1000;
/** The whole script: the lead-in and every movement. */
export const RECORDING_MS = LEAD_MS + FACE_STEPS.length * STEP_MS;

/** When movement `index` is scheduled to begin, in ms from the start of the recording. */
export const stepStartMs = (index: number) => LEAD_MS + index * STEP_MS;

export type Moment =
  { kind: 'lead'; secondsLeft: number } | { kind: 'step'; index: number; step: FaceStep; secondsLeft: number } | { kind: 'done' };

const wholeSecondsLeft = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

/** What the person is asked to do `elapsedMs` after the recorder started. */
export function momentAt(elapsedMs: number): Moment {
  if (elapsedMs < LEAD_MS) return { kind: 'lead', secondsLeft: wholeSecondsLeft(LEAD_MS - elapsedMs) };
  const into = elapsedMs - LEAD_MS;
  const index = Math.floor(into / STEP_MS);
  if (index >= FACE_STEPS.length) return { kind: 'done' };
  return { kind: 'step', index, step: FACE_STEPS[index]!, secondsLeft: wholeSecondsLeft(STEP_MS - (into - index * STEP_MS)) };
}

/**
 * The timings the page vouches for. `startedAt[i]` is when (ms since the recorder started) instruction `i` appeared on screen; each movement
 * ends when the next begins (the last one when the recording stopped). Everything is clamped into the video's own length and made strictly
 * increasing, so the server's checks (`FaceMetaSchema`) never reject an honest recording because of a few milliseconds of timer jitter.
 */
export function buildMeta(startedAt: readonly number[], stoppedAt: number): FaceMeta {
  const max = FACE_LIMITS.maxDurationSeconds * 1000;
  const durationMs = Math.min(max, Math.max(1_000, Math.round(stoppedAt)));
  const steps = FACE_STEPS.map((step, i) => {
    const start = Math.round(Math.min(Math.max(startedAt[i] ?? 0, 0), durationMs - 1));
    const rawEnd = Math.round(Math.min(i + 1 < FACE_STEPS.length ? (startedAt[i + 1] ?? durationMs) : stoppedAt, durationMs));
    return { step, startMs: start, endMs: Math.max(rawEnd, start + 1) };
  });
  // A later step never starts before the one before it ended.
  for (let i = 1; i < steps.length; i++) {
    const prev = steps[i - 1]!;
    const cur = steps[i]!;
    if (cur.startMs < prev.endMs) {
      cur.startMs = prev.endMs;
      cur.endMs = Math.max(cur.endMs, cur.startMs + 1);
    }
  }
  return { consent: true, durationMs, steps };
}

const CANDIDATES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'] as const;

/** `video/webm;codecs=vp9` → `video/webm`: the server wants the bare type in `Content-Type`. */
export const baseMime = (mime: string) => (mime.split(';')[0] ?? '').trim().toLowerCase();

/**
 * The first format the browser can record AND the server accepts (WebM VP9, VP8, then MP4 for iPhones). `undefined` = none matched: the caller
 * lets the browser choose and then checks what it chose.
 */
export function pickRecorderMime(isSupported: ((mime: string) => boolean) | undefined, accepted: readonly string[]): string | undefined {
  if (!isSupported) return undefined;
  return CANDIDATES.find((m) => accepted.includes(baseMime(m)) && isSupported(m));
}

/** The token is the part of the address after `#`; anything that is not exactly 43 URL-safe characters is not a token. */
export function tokenFromHash(hash: string): string | null {
  const raw = hash.replace(/^#/, '');
  return FACE_TOKEN_RE.test(raw) ? raw : null;
}

/** Milliseconds from the device clock to the server's (from its `Date` header, one-second resolution), so the countdown matches the server. */
export function clockOffset(serverDate: string | null, nowMs: number): number {
  const server = serverDate ? Date.parse(serverDate) : NaN;
  if (!Number.isFinite(server)) return 0;
  // Only a plausible difference is believed; the server decides expiry anyway.
  const diff = server - nowMs;
  return Math.abs(diff) > 24 * 3_600_000 ? 0 : diff;
}

export const formatClock = (totalSeconds: number) => {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
