/**
 * What the face-landmark model's output is turned into (ADR-0037): a handful of numbers that say where the head points and whether the person smiles.
 * Pure functions on plain data (no model, no DOM), so they are tested with made-up landmarks. The model itself is in ./detector.ts.
 *
 * All positions are the model's normalised picture coordinates (0 to 1 across and down the camera frame). The head's turn is a ratio of the face's OWN
 * width and height, so it does not depend on how near the camera is held. Which way is "positive" depends on how the camera hands over the picture
 * (mirrored or not), so nothing here assumes it: ./movementCheck.ts asks for a turn to one side and then a turn to the OPPOSITE side.
 */
import { OVAL } from './geometry';

export interface Point {
  x: number;
  y: number;
}

/** What one frame says. `yaw` grows as the nose moves across the face; `pitch` is how far down the face the nose tip sits (forehead 0, chin 1). */
export interface Measurement {
  yaw: number;
  pitch: number;
  /** 0 to 1: how much the corners of the mouth are raised. */
  smile: number;
  /** The face's width as a share of the frame's width. */
  size: number;
  /** The middle of the face, as a share of the frame. */
  centerX: number;
  centerY: number;
}

// Indices of the model's 468-point face mesh.
const NOSE_TIP = 1;
const FOREHEAD = 10;
const CHIN = 152;
const CHEEK_A = 234;
const CHEEK_B = 454;

const finite = (p: Point | undefined): p is Point => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** The numbers of one frame, or `null` when the landmarks are missing or cannot be a face (a degenerate or non-finite shape). */
export function measureFace(landmarks: readonly Point[] | undefined, smile: number): Measurement | null {
  const nose = landmarks?.[NOSE_TIP];
  const top = landmarks?.[FOREHEAD];
  const chin = landmarks?.[CHIN];
  const a = landmarks?.[CHEEK_A];
  const b = landmarks?.[CHEEK_B];
  if (!finite(nose) || !finite(top) || !finite(chin) || !finite(a) || !finite(b)) return null;
  const width = Math.abs(b.x - a.x);
  const height = Math.abs(chin.y - top.y);
  if (width < 1e-3 || height < 1e-3) return null;
  const centerX = (a.x + b.x) / 2;
  return {
    yaw: (nose.x - centerX) / width,
    pitch: (nose.y - top.y) / (chin.y - top.y),
    smile: Number.isFinite(smile) ? clamp01(smile) : 0,
    size: width,
    centerX,
    centerY: (top.y + chin.y) / 2,
  };
}

/** The model reports the smile as two scores (one per side of the mouth); the weaker side must smile too, so the mean of both is used. */
export const smileScore = (left: number | undefined, right: number | undefined): number =>
  Number.isFinite(left) && Number.isFinite(right) ? clamp01(((left as number) + (right as number)) / 2) : 0;

/** Whether the face is where the check can read it: not too far, not too near, not away from the oval. Measured on what the person sees (`./geometry.ts`). */
export type Framing = 'ok' | 'too_far' | 'too_near' | 'off_center';
/**
 * Two tolerances around the oval. `fit` is "ready to start" (the face sits inside the drawing: the ring turns green); `FRAMING` is what the check puts up with
 * once it is under way (a head that turns or tips moves a little, and a flicker of one frame must not throw the person out). Both are shares of the stage.
 */
export const FIT = { minSize: 0.35, maxSize: 0.62, maxOffsetX: 0.09, maxOffsetY: 0.1 } as const;
export const FRAMING = { minSize: 0.27, maxSize: 0.76, maxOffsetX: 0.16, maxOffsetY: 0.18 } as const;

export function framingOf(m: Measurement, tolerance: typeof FRAMING | typeof FIT = FRAMING): Framing {
  if (m.size < tolerance.minSize) return 'too_far';
  if (m.size > tolerance.maxSize) return 'too_near';
  if (Math.abs(m.centerX - OVAL.cx) > tolerance.maxOffsetX || Math.abs(m.centerY - OVAL.cy) > tolerance.maxOffsetY) return 'off_center';
  return 'ok';
}
