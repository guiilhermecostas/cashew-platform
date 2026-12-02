import { describe, expect, it } from 'vitest';
import { FACE_TOKEN_RE } from '@cashew/shared';
import { baseMime, clockOffset, formatClock, pickRecorderMime, tokenFromHash } from './timeline';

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
