import { describe, expect, it } from 'vitest';
import { OVAL, STAGE_ASPECT, toStage, visibleShare } from './geometry';
import { FIT, FRAMING, framingOf, measureFace } from './metrics';
import { mesh } from './meshFixture';

const m = (o: Parameters<typeof mesh>[0] = {}) => measureFace(mesh(o), 0)!;

describe('what the stage shows of the camera picture', () => {
  it("a picture of the stage's own shape is shown whole", () => {
    expect(visibleShare({ w: 480, h: 640 })).toEqual({ w: 1, h: 1 });
    expect(STAGE_ASPECT).toBe(0.75);
  });
  it('a wide picture (a laptop) is cropped at the sides, a tall one (a phone held long) at the top and bottom', () => {
    expect(visibleShare({ w: 640, h: 480 }).w).toBeCloseTo(0.5625, 4);
    expect(visibleShare({ w: 640, h: 480 }).h).toBe(1);
    expect(visibleShare({ w: 360, h: 800 }).w).toBe(1);
    expect(visibleShare({ w: 360, h: 800 }).h).toBeCloseTo(0.6, 4);
  });
});

describe('the measurement, on what the person sees', () => {
  it('is left alone for a picture that is shown whole, and for one of unknown size', () => {
    const base = m({ size: 0.5, cx: 0.4, cy: 0.6 });
    expect(toStage(base, { w: 480, h: 640 })).toEqual(base);
    expect(toStage(base, { w: 0, h: 0 })).toEqual(base);
  });

  it('a wide camera: the same face looks bigger inside the stage, and the middle of the picture is the middle of the stage', () => {
    const s = toStage(m({ size: 0.3, cx: 0.5, cy: 0.5 }), { w: 640, h: 480 });
    expect(s.size).toBeCloseTo(0.3 / 0.5625, 4);
    expect(s.centerX).toBeCloseTo(0.5, 6);
    expect(s.centerY).toBeCloseTo(0.5, 6);
  });

  it('a face in the cropped part of a wide picture lands outside the stage (and is "off centre")', () => {
    const s = toStage(m({ size: 0.3, cx: 0.9, cy: 0.5 }), { w: 640, h: 480 });
    expect(s.centerX).toBeGreaterThan(1);
    expect(framingOf(s)).toBe('off_center');
  });

  it("does not change the head's turn, the tip or the smile", () => {
    const base = measureFace(mesh({ yaw: 0.15, pitch: 0.6 }), 0.5)!;
    const s = toStage(base, { w: 640, h: 480 });
    expect([s.yaw, s.pitch, s.smile]).toEqual([base.yaw, base.pitch, base.smile]);
  });
});

describe('the oval and the tolerances', () => {
  it('the oval is inside the stage, centred across, and as tall as a face is (a little more than 1.2 times its width)', () => {
    expect(OVAL.cx).toBe(0.5);
    expect(OVAL.cy - OVAL.ry).toBeGreaterThan(0);
    expect(OVAL.cy + OVAL.ry).toBeLessThan(1);
    const ratio = (2 * OVAL.ry) / STAGE_ASPECT / (2 * OVAL.rx); // height over width, on the screen
    expect(ratio).toBeGreaterThan(1.2);
    expect(ratio).toBeLessThan(1.5);
  });

  it('a face that fills the oval is ready; one a little off is still readable once the check is under way', () => {
    const fits = { ...m({ size: 0.5 }), centerX: OVAL.cx, centerY: OVAL.cy };
    expect(framingOf(fits, FIT)).toBe('ok');
    const drifted = { ...fits, centerX: OVAL.cx + 0.12 };
    expect(framingOf(drifted, FIT)).toBe('off_center');
    expect(framingOf(drifted, FRAMING)).toBe('ok');
  });

  it('the start is stricter than the check in every direction', () => {
    expect(FIT.minSize).toBeGreaterThan(FRAMING.minSize);
    expect(FIT.maxSize).toBeLessThan(FRAMING.maxSize);
    expect(FIT.maxOffsetX).toBeLessThan(FRAMING.maxOffsetX);
    expect(FIT.maxOffsetY).toBeLessThan(FRAMING.maxOffsetY);
  });

  it('too small or too big for the oval is told apart from not being in it', () => {
    const at = (size: number) => ({ ...m({ size }), centerX: OVAL.cx, centerY: OVAL.cy });
    expect(framingOf(at(FIT.minSize - 0.02), FIT)).toBe('too_far');
    expect(framingOf(at(FIT.maxSize + 0.02), FIT)).toBe('too_near');
  });
});
