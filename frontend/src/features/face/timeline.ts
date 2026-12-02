import { FACE_TOKEN_RE } from '@cashew/shared';

/**
 * Small pure helpers of the capture page (no DOM, no timers): which video format the browser should record, the token in the address, the server's clock and
 * how a countdown is written. The movement check itself is in ./check.
 */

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
