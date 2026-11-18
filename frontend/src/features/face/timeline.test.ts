import { describe, expect, it } from 'vitest';
import { FACE_LIMITS, FACE_STEPS, FACE_TOKEN_RE, FaceMetaSchema } from '@cashew/shared';
import {
  LEAD_IN_SECONDS,
  RECORDING_MS,
  baseMime,
  buildMeta,
  clockOffset,
  formatClock,
  momentAt,
  pickRecorderMime,
  stepStartMs,
  tokenFromHash,
} from './timeline';

const LEAD = LEAD_IN_SECONDS * 1000;
const STEP = FACE_LIMITS.stepSeconds * 1000;

describe('momentAt: what is asked of the person, second by second', () => {
  it('starts with the lead-in, counting down', () => {
    expect(momentAt(0)).toEqual({ kind: 'lead', secondsLeft: LEAD_IN_SECONDS });
    expect(momentAt(LEAD - 1)).toEqual({ kind: 'lead', secondsLeft: 1 });
  });

  it('asks for each movement in order, each for stepSeconds, with a countdown that never shows 0', () => {
    expect(momentAt(LEAD)).toEqual({ kind: 'step', index: 0, step: 'left', secondsLeft: FACE_LIMITS.stepSeconds });
    expect(momentAt(LEAD + STEP - 1)).toEqual({ kind: 'step', index: 0, step: 'left', secondsLeft: 1 });
    expect(momentAt(LEAD + STEP)).toMatchObject({ kind: 'step', index: 1, step: 'right' });
    expect(momentAt(LEAD + 2 * STEP + 1500)).toMatchObject({ kind: 'step', index: 2, step: 'smile', secondsLeft: 3 });
  });

  it('is done when the script is over', () => {
    expect(momentAt(RECORDING_MS - 1)).toMatchObject({ kind: 'step', step: 'smile', secondsLeft: 1 });
    expect(momentAt(RECORDING_MS)).toEqual({ kind: 'done' });
    expect(momentAt(RECORDING_MS + 10_000)).toEqual({ kind: 'done' });
  });

  it('the whole script fits the server limit, and the schedule agrees with stepStartMs', () => {
    expect(RECORDING_MS).toBeLessThanOrEqual(FACE_LIMITS.maxDurationSeconds * 1000);
    FACE_STEPS.forEach((s, i) => expect(momentAt(stepStartMs(i))).toMatchObject({ kind: 'step', index: i, step: s }));
  });
});

describe('buildMeta: the timings sent with the video', () => {
  it('an honest run gives what the server accepts, with each movement ending where the next begins', () => {
    const meta = buildMeta([2003, 6010, 10001], 14012);
    expect(FaceMetaSchema.safeParse(meta).success).toBe(true);
    expect(meta).toEqual({
      consent: true,
      durationMs: 14012,
      steps: [
        { step: 'left', startMs: 2003, endMs: 6010 },
        { step: 'right', startMs: 6010, endMs: 10001 },
        { step: 'smile', startMs: 10001, endMs: 14012 },
      ],
    });
  });

  it('rounds to whole milliseconds (the schema wants integers)', () => {
    const meta = buildMeta([2000.4, 6000.6, 10000.2], 14000.7);
    expect(FaceMetaSchema.safeParse(meta).success).toBe(true);
    for (const s of meta.steps) expect(Number.isInteger(s.startMs) && Number.isInteger(s.endMs)).toBe(true);
  });

  it('keeps every step inside the video and strictly increasing, whatever the timer jitter', () => {
    // a movement that "started" after the video ended, one before zero, one at the very end
    for (const marks of [[-5, 6000, 10000], [2000, 14500, 14600], [2000, 2000, 2000], [], [0, 0, 0]]) {
      const meta = buildMeta(marks, 14000);
      expect(FaceMetaSchema.safeParse(meta).success, JSON.stringify(marks)).toBe(true);
      for (const s of meta.steps) {
        expect(s.startMs).toBeGreaterThanOrEqual(0);
        expect(s.endMs).toBeGreaterThan(s.startMs);
      }
    }
  });

  it('a recording shorter than one second or longer than the limit is clamped into the allowed range', () => {
    expect(buildMeta([0, 10, 20], 100).durationMs).toBe(1000);
    expect(buildMeta([2000, 6000, 10000], 99_000).durationMs).toBe(FACE_LIMITS.maxDurationSeconds * 1000);
  });
});

describe('pickRecorderMime', () => {
  const all = ['video/webm', 'video/mp4'];
  it('prefers WebM VP9, then VP8, then plain WebM, then MP4 (iPhone)', () => {
    expect(pickRecorderMime(() => true, all)).toBe('video/webm;codecs=vp9');
    expect(pickRecorderMime((m) => m !== 'video/webm;codecs=vp9', all)).toBe('video/webm;codecs=vp8');
    expect(pickRecorderMime((m) => m === 'video/mp4', all)).toBe('video/mp4');
  });
  it('never picks a type the server does not accept, and says "let the browser choose" when nothing matches', () => {
    expect(pickRecorderMime(() => true, ['video/mp4'])).toBe('video/mp4');
    expect(pickRecorderMime(() => false, all)).toBeUndefined();
    expect(pickRecorderMime(undefined, all)).toBeUndefined();
  });
  it('baseMime strips the codecs', () => {
    expect(baseMime('video/webm;codecs=vp9')).toBe('video/webm');
    expect(baseMime('VIDEO/MP4; codecs=avc1')).toBe('video/mp4');
    expect(baseMime('')).toBe('');
  });
});

describe('tokenFromHash', () => {
  const token = 'A'.repeat(43);
  it('reads exactly a 43-character URL-safe token after the #', () => {
    expect(tokenFromHash(`#${token}`)).toBe(token);
    expect(FACE_TOKEN_RE.test(tokenFromHash(`#${'a-_B9'.repeat(8)}abc`)!)).toBe(true);
  });
  it('anything else is no token (no network call is worth making)', () => {
    for (const h of ['', '#', `#${token}x`, `#${token.slice(1)}`, `#token=${token}`, `#${'+'.repeat(43)}`, `#${token}%0a`])
      expect(tokenFromHash(h), h).toBeNull();
  });
});

describe('clockOffset and formatClock', () => {
  it('the offset is the server clock minus the device clock; absurd or missing dates are ignored', () => {
    const now = Date.parse('2026-11-18T10:00:00Z');
    expect(clockOffset('Wed, 18 Nov 2026 10:00:30 GMT', now)).toBe(30_000);
    expect(clockOffset('Wed, 18 Nov 2026 09:59:00 GMT', now)).toBe(-60_000);
    expect(clockOffset(null, now)).toBe(0);
    expect(clockOffset('not a date', now)).toBe(0);
    expect(clockOffset('Wed, 18 Nov 2030 10:00:00 GMT', now)).toBe(0);
  });
  it('formats a countdown as m:ss', () => {
    expect(formatClock(300)).toBe('5:00');
    expect(formatClock(61)).toBe('1:01');
    expect(formatClock(9.4)).toBe('0:09');
    expect(formatClock(-3)).toBe('0:00');
  });
});
