// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { TICKS, tickRing } from './ticks';

const lengthOf = (k: { x1: number; y1: number; x2: number; y2: number }) => Math.hypot(k.x2 - k.x1, k.y2 - k.y1);
const none = { step: null, progress: 0, done: 0, total: 5 } as const;
const lit = (r: ReturnType<typeof tickRing>) => r.filter((k) => k.lit).length;

describe('the ring of sticks around the face', () => {
  it('has a fixed number of sticks, all alike and unlit before anything is done', () => {
    const r = tickRing(none);
    expect(r).toHaveLength(TICKS);
    expect(lit(r)).toBe(0);
    for (const k of r) expect(lengthOf(k)).toBeCloseTo(8, 5);
  });

  it('points away from the oval: every stick starts outside it and ends farther out, the first one at the top', () => {
    const r = tickRing(none);
    const top = r[0]!;
    expect(top.x1).toBeCloseTo(150, 3); // the middle of the picture
    expect(top.y2).toBeLessThan(top.y1); // upwards
    const right = r[TICKS / 4]!;
    expect(right.x2).toBeGreaterThan(right.x1);
    expect(right.y1).toBeCloseTo(right.y2, 3);
    const bottom = r[TICKS / 2]!;
    expect(bottom.y2).toBeGreaterThan(bottom.y1);
    for (const k of r)
      expect(Math.hypot(k.x2 - 150, (k.y2 - 176) / (136 / 102))).toBeGreaterThan(Math.hypot(k.x1 - 150, (k.y1 - 176) / (136 / 102)));
  });

  it('lights the ring clockwise from the top as movements are done: each finished movement is a fifth of it', () => {
    expect(lit(tickRing({ step: 'side_a', progress: 0, done: 0, total: 5 }))).toBe(0);
    expect(lit(tickRing({ step: 'side_b', progress: 0, done: 1, total: 5 }))).toBe(TICKS / 5);
    expect(lit(tickRing({ step: 'down', progress: 0, done: 3, total: 5 }))).toBe((3 * TICKS) / 5);
    expect(lit(tickRing({ step: null, progress: 0, done: 5, total: 5 }))).toBe(TICKS); // passed: the whole ring
    const half = tickRing({ step: 'up', progress: 0.5, done: 2, total: 5 });
    expect(half.findIndex((k) => !k.lit)).toBe(half.filter((k) => k.lit).length); // the lit ones are a run from the top, never scattered
    expect(lit(half)).toBeGreaterThan(lit(tickRing({ step: 'up', progress: 0, done: 2, total: 5 })));
  });

  it('stretches the sticks on the side the movement goes to, more as it is made, and not elsewhere', () => {
    const at = (p: number, step: 'up' | 'down' | 'side_a') => tickRing({ step, progress: p, done: 0, total: 5 });
    const up = at(1, 'up');
    expect(lengthOf(up[0]!)).toBeGreaterThan(lengthOf(up[TICKS / 2]!)); // the top grows, the bottom does not
    expect(lengthOf(at(0.5, 'up')[0]!)).toBeGreaterThan(lengthOf(at(0, 'up')[0]!));
    expect(lengthOf(at(0.5, 'up')[0]!)).toBeLessThan(lengthOf(at(1, 'up')[0]!));
    const down = at(1, 'down');
    expect(lengthOf(down[TICKS / 2]!)).toBeGreaterThan(lengthOf(down[0]!));
    const side = at(1, 'side_a');
    expect(lengthOf(side[TICKS / 4]!)).toBeGreaterThan(lengthOf(side[0]!)); // both sides: the page does not know which way the camera mirrors
    expect(lengthOf(side[(3 * TICKS) / 4]!)).toBeGreaterThan(lengthOf(side[0]!));
    expect(lengthOf(side[TICKS / 4]!)).toBeCloseTo(lengthOf(side[(3 * TICKS) / 4]!), 5);
  });

  it('the smile swells the whole ring a little, evenly', () => {
    const r = tickRing({ step: 'smile', progress: 1, done: 4, total: 5 });
    const longest = Math.max(...r.map(lengthOf));
    const shortest = Math.min(...r.map(lengthOf));
    expect(longest - shortest).toBeLessThan(5); // only the lit/unlit difference, no sector
  });

  it('is safe with nonsense: progress outside 0 to 1, NaN, more done than there are movements, no movements', () => {
    for (const progress of [-3, 7, Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = tickRing({ step: 'up', progress, done: 1, total: 5 });
      expect(r).toHaveLength(TICKS);
      for (const k of r) for (const v of [k.x1, k.y1, k.x2, k.y2]) expect(Number.isFinite(v)).toBe(true);
    }
    expect(lit(tickRing({ step: null, progress: 0, done: 99, total: 5 }))).toBe(TICKS);
    expect(tickRing({ step: 'up', progress: 0.5, done: 0, total: 0 })).toHaveLength(TICKS);
  });
});
