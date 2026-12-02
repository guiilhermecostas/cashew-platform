import type { FaceCheckStep } from '@cashew/shared';
import { OVAL, VIEWBOX } from './check/geometry';

/**
 * The oval over the camera (ADR-0037): where to put the face, and how the movement is going. It replaces the written instructions under the picture:
 *  - the dimmed frame and the oval show where the face goes (white while looking, amber when it must move, green when it fits);
 *  - during the check, a ring fills around the oval as the movement is made, and five dots count the movements;
 *  - arrows pulse on the side the head is to go (both sides for "one side": the page does not know which way the camera mirrors), a curve for the smile.
 * Pure drawing: no state of its own, no text (the caption and the screen-reader line are the page's). Decorative, so hidden from assistive technology.
 */
export type GuideTone = 'looking' | 'adjust' | 'ready';

export interface FaceGuideProps {
  tone: GuideTone;
  /** The movement being asked, or null before the first one and in the preview. */
  step: FaceCheckStep | null;
  /** How far the current movement is, 0 to 1. */
  progress: number;
  /** Movements done, and how many there are; the dots are shown only during the check. */
  done: number;
  total: number;
  showDots: boolean;
}

const W = VIEWBOX.w;
const H = VIEWBOX.h;
const cx = OVAL.cx * W;
const cy = OVAL.cy * H;
const rx = OVAL.rx * W;
const ry = OVAL.ry * H;
/** The oval as a path that starts at the top and goes round once (an ellipse element cannot choose where it starts, and the ring has to fill from the top). */
const OVAL_PATH = `M ${cx} ${cy - ry} A ${rx} ${ry} 0 1 1 ${cx} ${cy + ry} A ${rx} ${ry} 0 1 1 ${cx} ${cy - ry}`;
const DOT_Y = H - 16;

/** Chevrons pointing away from the oval, one group per side. */
const SIDE = {
  left: `${cx - rx - 12},${cy - 16} ${cx - rx - 24},${cy} ${cx - rx - 12},${cy + 16}`,
  right: `${cx + rx + 12},${cy - 16} ${cx + rx + 24},${cy} ${cx + rx + 12},${cy + 16}`,
};
// Up and down point inside the oval's top and bottom edge: outside, they would be under the caption or off the picture.
const UP = `${cx - 14},${cy - ry + 30} ${cx},${cy - ry + 18} ${cx + 14},${cy - ry + 30}`;
const DOWN = `${cx - 14},${cy + ry - 30} ${cx},${cy + ry - 18} ${cx + 14},${cy + ry - 30}`;
const SMILE = `M ${cx - 34} ${cy + 60} Q ${cx} ${cy + 94} ${cx + 34} ${cy + 60}`;

export function FaceGuide({ tone, step, progress, done, total, showDots }: FaceGuideProps) {
  const fill = Math.max(0, Math.min(1, progress));
  return (
    <svg
      className="face-guide-svg"
      data-tone={tone}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <mask id="face-oval-cut">
          <rect width={W} height={H} fill="#fff" />
          <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="#000" />
        </mask>
      </defs>
      <rect className="face-dim" width={W} height={H} mask="url(#face-oval-cut)" />
      <ellipse className="face-ring" cx={cx} cy={cy} rx={rx} ry={ry} />
      {step && <path className="face-ring-fill" d={OVAL_PATH} pathLength={1} strokeDasharray={`${fill} 1`} />}
      {(step === 'side_a' || step === 'side_b') && (
        <g className="face-cue face-cue-sides">
          <polyline points={SIDE.left} />
          <polyline points={SIDE.right} />
        </g>
      )}
      {step === 'up' && <polyline className="face-cue face-cue-up" points={UP} />}
      {step === 'down' && <polyline className="face-cue face-cue-down" points={DOWN} />}
      {step === 'smile' && <path className="face-cue face-cue-smile" d={SMILE} />}
      {showDots &&
        Array.from({ length: total }, (_, i) => (
          <circle
            key={i}
            className="face-dot"
            data-state={i < done ? 'done' : i === done ? 'now' : 'next'}
            cx={cx + (i - (total - 1) / 2) * 20}
            cy={DOT_Y}
            r={5}
          />
        ))}
    </svg>
  );
}
