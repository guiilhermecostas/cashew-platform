import type { FaceCheckStep } from '@cashew/shared';
import { OVAL, VIEWBOX } from './geometry';

/**
 * The ring of sticks around the face (like the one that draws itself while a phone learns a face): pure arithmetic, no drawing, so it can be tested.
 *
 *  - `TICKS` sticks stand around the oval, the first at the top, going clockwise. Each one points away from the oval.
 *  - The sticks that belong to what has been done are LIT: the ring fills round once over the whole check (movement by movement), so how far along the
 *    person is can be seen at a glance.
 *  - The movement being made stretches the sticks on the side it goes to (the top for "up", the bottom for "down", both sides for "to one side" - the page
 *    does not know which way the camera mirrors - and a gentle swell all round for the smile), more and more as the movement is made, and they shrink back
 *    when it is done.
 */
export const TICKS = 60;
const GAP = 6; // between the oval and the foot of a stick (the face is not touched)
const SHORT = 8; // a stick at rest
const LIT = 12; // a stick that belongs to what is done
const STRETCH = 12; // how much more the sticks of the movement being made can grow
const SECTOR_HALF_WIDTH = 55; // degrees on each side of the middle of the sector that is stretched

export interface Tick {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  lit: boolean;
}

const cx = OVAL.cx * VIEWBOX.w;
const cy = OVAL.cy * VIEWBOX.h;
const rx = OVAL.rx * VIEWBOX.w;
const ry = OVAL.ry * VIEWBOX.h;

/** Where each movement pulls the ring, in degrees clockwise from the top; `null` = the whole ring (the smile has no side). */
const CENTRES: Record<FaceCheckStep, readonly number[] | null> = {
  side_a: [90, 270],
  side_b: [90, 270],
  up: [0],
  down: [180],
  smile: null,
};

/** 1 in the middle of a sector, falling smoothly to 0 at its edge. */
const sectorWeight = (angle: number, centres: readonly number[]): number => {
  let best = 0;
  for (const c of centres) {
    const d = Math.abs(((angle - c + 540) % 360) - 180); // the distance round the circle, 0 to 180
    if (d < SECTOR_HALF_WIDTH) best = Math.max(best, Math.cos((Math.PI / 2) * (d / SECTOR_HALF_WIDTH)) ** 2);
  }
  return best;
};

const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);

/** The sticks for this moment of the check. `done` movements are finished (lit), `progress` is how far the movement being made is (0 to 1). */
export function tickRing(opts: { step: FaceCheckStep | null; progress: number; done: number; total: number }): Tick[] {
  const progress = clamp01(opts.progress);
  const total = Math.max(1, opts.total);
  const filled = opts.step || opts.done > 0 ? clamp01((Math.min(opts.done, total) + (opts.step ? progress : 0)) / total) : 0;
  const centres = opts.step ? CENTRES[opts.step] : undefined;
  return Array.from({ length: TICKS }, (_, i) => {
    const angle = (360 * i) / TICKS;
    const a = (angle * Math.PI) / 180;
    // the point on the oval and its outward direction (the normal of an ellipse is not the radius)
    const px = cx + rx * Math.sin(a);
    const py = cy - ry * Math.cos(a);
    const nx = Math.sin(a) / rx;
    const ny = -Math.cos(a) / ry;
    const len = Math.hypot(nx, ny);
    const lit = (i + 0.5) / TICKS <= filled;
    const pull = !opts.step ? 0 : centres === null ? 0.35 : sectorWeight(angle, centres ?? []);
    const length = (lit ? LIT : SHORT) + STRETCH * pull * progress;
    const ux = nx / len;
    const uy = ny / len;
    return { x1: px + ux * GAP, y1: py + uy * GAP, x2: px + ux * (GAP + length), y2: py + uy * (GAP + length), lit };
  });
}
