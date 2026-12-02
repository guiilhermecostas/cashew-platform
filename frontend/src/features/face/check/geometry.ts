import type { Measurement } from './metrics';

/**
 * Where the face has to be, as the person sees it (ADR-0037): an oval drawn over the camera, like a bank's identity check. The oval and the check's idea of "in
 * the frame" are the SAME shape, so a face that fits the drawing is a face the check can read.
 *
 * Positions are shares of the camera stage (0 to 1 across and down). The stage is always 3:4 (`STAGE_ASPECT`; the CSS keeps it so) and shows the camera
 * picture the way `object-fit: cover` does, cropping whichever side is too long. `toStage` turns a measurement made on the whole camera frame into one made on
 * what the person actually sees, so a wide laptop camera and a tall phone camera land on the same oval.
 */
export const STAGE_ASPECT = 3 / 4;
/** The oval, in a 300 x 400 drawing (the same shares). */
export const OVAL = { cx: 0.5, cy: 0.44, rx: 0.34, ry: 0.34 } as const;
export const VIEWBOX = { w: 300, h: 400 } as const;

export interface FrameSize {
  w: number;
  h: number;
}

/** The share of the camera frame the stage shows, across and down (one of them is 1: the stage fills the frame in that direction). */
export function visibleShare(frame: FrameSize): { w: number; h: number } {
  const fa = frame.w / frame.h;
  return fa > STAGE_ASPECT ? { w: STAGE_ASPECT / fa, h: 1 } : { w: 1, h: fa / STAGE_ASPECT };
}

/** The same measurement, with position and size as shares of the stage instead of the whole camera frame. A frame of unknown size is left as it is. */
export function toStage(m: Measurement, frame: FrameSize): Measurement {
  if (!(frame.w > 0) || !(frame.h > 0)) return m;
  const v = visibleShare(frame);
  return {
    ...m,
    size: m.size / v.w,
    centerX: (m.centerX - (1 - v.w) / 2) / v.w,
    centerY: (m.centerY - (1 - v.h) / 2) / v.h,
  };
}
