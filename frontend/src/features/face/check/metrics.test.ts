import { describe, expect, it } from 'vitest';
import { FRAMING, framingOf, measureFace, smileScore, type Point } from './metrics';
import { mesh } from './meshFixture';

describe('measuring a frame', () => {
  it('reads the turn of the head as a ratio of the face’s own width, and the nose height as a ratio of its height', () => {
    const m = measureFace(mesh({ yaw: 0.12, pitch: 0.6 }), 0.1)!;
    expect(m.yaw).toBeCloseTo(0.12, 6);
    expect(m.pitch).toBeCloseTo(0.6, 6);
    expect(m.smile).toBe(0.1);
    expect(m.size).toBeCloseTo(0.4, 6);
  });

  it('does not depend on how near the camera is held: the same pose at half the size gives the same numbers', () => {
    const near = measureFace(mesh({ yaw: -0.1, pitch: 0.5, size: 0.5 }), 0)!;
    const far = measureFace(mesh({ yaw: -0.1, pitch: 0.5, size: 0.25 }), 0)!;
    expect(far.yaw).toBeCloseTo(near.yaw, 6);
    expect(far.pitch).toBeCloseTo(near.pitch, 6);
  });

  it('answers the same whichever way the camera hands over the picture (mirrored: the two cheeks swap)', () => {
    const points = mesh({ yaw: 0.1 });
    const swapped = [...points];
    swapped[234] = points[454]!;
    swapped[454] = points[234]!;
    const a = measureFace(points, 0)!;
    const b = measureFace(swapped, 0)!;
    expect(b.size).toBeCloseTo(a.size, 6);
    expect(Math.abs(b.yaw)).toBeCloseTo(Math.abs(a.yaw), 6);
  });

  it.each([
    ['no landmarks', undefined],
    ['too few landmarks', [{ x: 0.5, y: 0.5 }]],
    ['a non-finite point', Object.assign(mesh(), { 1: { x: NaN, y: 0.5 } })],
    ['a collapsed face', Object.assign(mesh(), { 234: { x: 0.5, y: 0.5 }, 454: { x: 0.5, y: 0.5 } })],
    ['no height', Object.assign(mesh(), { 10: { x: 0.5, y: 0.5 }, 152: { x: 0.5, y: 0.5 } })],
  ])('is no measurement for %s', (_label, landmarks) => {
    expect(measureFace(landmarks as Point[] | undefined, 0)).toBeNull();
  });

  it('keeps the smile between 0 and 1 and treats anything that is not a number as no smile', () => {
    expect(measureFace(mesh(), 7)!.smile).toBe(1);
    expect(measureFace(mesh(), -3)!.smile).toBe(0);
    expect(measureFace(mesh(), NaN)!.smile).toBe(0);
  });
});

describe('the smile score', () => {
  it('is the mean of both sides of the mouth, so a half smile does not pass for a whole one', () => {
    expect(smileScore(0.8, 0.6)).toBeCloseTo(0.7, 6);
    expect(smileScore(1, 0)).toBe(0.5);
  });
  it('is 0 when the model gave nothing', () => {
    expect(smileScore(undefined, 0.9)).toBe(0);
    expect(smileScore(NaN, NaN)).toBe(0);
  });
});

describe('where the face is in the picture', () => {
  it('is fine in the middle at a normal distance', () => {
    expect(framingOf(measureFace(mesh(), 0)!)).toBe('ok');
  });
  it('says when the face is too far, too near or off to the side', () => {
    expect(framingOf(measureFace(mesh({ size: FRAMING.minSize - 0.05 }), 0)!)).toBe('too_far');
    expect(framingOf(measureFace(mesh({ size: FRAMING.maxSize + 0.05 }), 0)!)).toBe('too_near');
    expect(framingOf(measureFace(mesh({ cx: 0.85 }), 0)!)).toBe('off_center');
    expect(framingOf(measureFace(mesh({ cy: 0.1 }), 0)!)).toBe('off_center');
  });
});
