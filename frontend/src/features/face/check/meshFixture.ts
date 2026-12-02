import type { Point } from './metrics';

/** A 468-point mesh with only the five points the measurement reads (tests only). `yaw` and `pitch` are the ratios the measurement gives back. */
export const mesh = ({ yaw = 0, pitch = 0.55, size = 0.4, cx = 0.5, cy = 0.5 } = {}): Point[] => {
  const points: Point[] = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5 }));
  const top = cy - 0.2;
  const chin = cy + 0.2;
  points[234] = { x: cx - size / 2, y: cy };
  points[454] = { x: cx + size / 2, y: cy };
  points[1] = { x: cx + yaw * size, y: top + pitch * (chin - top) };
  points[10] = { x: cx, y: top };
  points[152] = { x: cx, y: chin };
  return points;
};
