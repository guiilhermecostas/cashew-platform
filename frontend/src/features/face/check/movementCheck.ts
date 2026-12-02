import { FACE_CHECK, FACE_LIMITS, FACE_STEPS, type FaceCheckStep } from '@cashew/shared';
import { framingOf, type Framing, type Measurement } from './metrics';

/**
 * The check that decides, while the person is being recorded, whether they really made every movement (ADR-0037). A pure state machine fed one measurement per
 * video frame (`feed`): no timers, no DOM, no model, so it is tested to the millisecond with scripted frames.
 *
 *   neutral ─► side_a ─► side_b ─► up ─► down ─► smile ─► passed          (any wait that runs out ─► failed)
 *
 *  - NEUTRAL: the person looks straight at the camera, steady, for `FACE_CHECK.neutralMs`. Their pose then is the zero every movement is measured from.
 *  - Each MOVEMENT is asked in turn and counts when its gain reaches `FACE_CHECK.minGain` and stays there for `FACE_CHECK.holdMs` (a flicker of one frame
 *    never counts). `side_b` must be a turn to the side OPPOSITE to `side_a`, and `down` the opposite of `up`: which way is which depends on how the camera hands
 *    over the picture, and the check does not guess it.
 *  - What a passed movement reports is the WEAKEST gain of its hold, so the figure the server sees is one the whole hold reached.
 * Times are milliseconds since the recording started.
 */
export const NEUTRAL_TIMEOUT_MS = 6_000;
const STEP_TIMEOUT_MS = FACE_LIMITS.stepTimeoutSeconds * 1000;
/** How still and how straight the neutral pose must be (ratios of the face's own size, and the smile score). */
const NEUTRAL = { maxSpreadYaw: 0.05, maxSpreadPitch: 0.04, maxYaw: 0.12, maxSmile: 0.3 } as const;

export type CheckHint = Exclude<Framing, 'ok'> | 'no_face' | 'hold_still' | null;

export type CheckState =
  | { phase: 'neutral'; hint: CheckHint; secondsLeft: number }
  | { phase: 'step'; index: number; step: FaceCheckStep; hint: CheckHint; secondsLeft: number; progress: number }
  | { phase: 'passed' }
  | { phase: 'failed'; reason: 'neutral' | 'timeout'; step: FaceCheckStep | null };

export interface StepEvidence {
  step: FaceCheckStep;
  /** When the instruction appeared. */
  startMs: number;
  /** When the movement had been held long enough. */
  endMs: number;
  /** The weakest gain of the hold, to three decimals. */
  gain: number;
}

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export class MovementCheck {
  private state: CheckState = { phase: 'neutral', hint: null, secondsLeft: seconds(NEUTRAL_TIMEOUT_MS) };
  private readonly done: StepEvidence[] = [];
  // neutral
  private window: Measurement[] = [];
  private windowStart: number | null = null;
  /** The last window was not steady: the person is asked to hold still until one is. */
  private unsteady = false;
  private base = { yaw: 0, pitch: 0 };
  // movements
  private index = 0;
  private stepStart = 0;
  private holdStart: number | null = null;
  private holdWeakest = Infinity;
  private sideDir = 0;
  private pitchDir = 0;

  /** One frame. `m` is `null` when no face was found in it. */
  feed(m: Measurement | null, nowMs: number): CheckState {
    if (this.state.phase === 'passed' || this.state.phase === 'failed') return this.state;
    this.state = this.state.phase === 'neutral' ? this.neutral(m, nowMs) : this.step(m, nowMs);
    return this.state;
  }

  /** The evidence of the five movements, once (and only once) every one of them was seen. */
  evidence(): readonly StepEvidence[] | null {
    return this.state.phase === 'passed' ? this.done : null;
  }

  // ── the neutral pose ───────────────────────────────────────────────────────────────────────────────────────────
  private neutral(m: Measurement | null, now: number): CheckState {
    if (now >= NEUTRAL_TIMEOUT_MS) return { phase: 'failed', reason: 'neutral', step: null };
    const left = { phase: 'neutral', secondsLeft: seconds(NEUTRAL_TIMEOUT_MS - now) } as const;
    const framing = m ? framingOf(m) : null;
    if (!m || framing === null || framing !== 'ok') {
      this.restartWindow();
      return { ...left, hint: framing === null || framing === 'ok' ? 'no_face' : framing };
    }
    if (this.windowStart === null) this.windowStart = now;
    this.window.push(m);
    if (now - this.windowStart < FACE_CHECK.neutralMs) return { ...left, hint: this.unsteady ? 'hold_still' : null };
    const yaws = this.window.map((f) => f.yaw);
    const pitches = this.window.map((f) => f.pitch);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
    const steady =
      spread(yaws) <= NEUTRAL.maxSpreadYaw &&
      spread(pitches) <= NEUTRAL.maxSpreadPitch &&
      Math.abs(mean(yaws)) <= NEUTRAL.maxYaw &&
      mean(this.window.map((f) => f.smile)) <= NEUTRAL.maxSmile;
    if (!steady) {
      this.unsteady = true;
      this.restartWindow();
      return { ...left, hint: 'hold_still' };
    }
    this.base = { yaw: mean(yaws), pitch: mean(pitches) };
    this.stepStart = now;
    return this.stepState(null, now, 0);
  }

  private restartWindow() {
    this.window = [];
    this.windowStart = null;
  }

  // ── the movements ──────────────────────────────────────────────────────────────────────────────────────────────
  /** How far the head (or the mouth) has gone the way `step` asks, and which side that was. */
  private gain(step: FaceCheckStep, m: Measurement): { gain: number; dir: number } {
    const dYaw = m.yaw - this.base.yaw;
    const dPitch = m.pitch - this.base.pitch;
    switch (step) {
      case 'side_a':
        return { gain: Math.abs(dYaw), dir: Math.sign(dYaw) };
      case 'side_b':
        return { gain: -dYaw * this.sideDir, dir: -this.sideDir };
      case 'up':
        return { gain: Math.abs(dPitch), dir: Math.sign(dPitch) };
      case 'down':
        return { gain: -dPitch * this.pitchDir, dir: -this.pitchDir };
      case 'smile':
        return { gain: m.smile, dir: 1 };
    }
  }

  private stepState(m: Measurement | null, now: number, gain: number, hint: CheckHint = null): CheckState {
    const step = FACE_STEPS[this.index]!;
    return {
      phase: 'step',
      index: this.index,
      step,
      hint,
      secondsLeft: seconds(STEP_TIMEOUT_MS - (now - this.stepStart)),
      progress: m ? Math.max(0, Math.min(1, gain / FACE_CHECK.minGain[step])) : 0,
    };
  }

  private step(m: Measurement | null, now: number): CheckState {
    const step = FACE_STEPS[this.index]!;
    if (now - this.stepStart >= STEP_TIMEOUT_MS) return { phase: 'failed', reason: 'timeout', step };
    const framing = m ? framingOf(m) : null;
    // A face out of the picture or off to the edge cannot be read: the hold starts over and the person is told why.
    if (!m || framing === 'too_far' || framing === 'too_near') {
      this.holdStart = null;
      this.holdWeakest = Infinity;
      return this.stepState(null, now, 0, framing === 'too_far' || framing === 'too_near' ? framing : 'no_face');
    }
    const { gain, dir } = this.gain(step, m);
    if (gain < FACE_CHECK.minGain[step]) {
      this.holdStart = null;
      this.holdWeakest = Infinity;
      return this.stepState(m, now, gain);
    }
    if (this.holdStart === null) this.holdStart = now;
    this.holdWeakest = Math.min(this.holdWeakest, gain);
    if (now - this.holdStart < FACE_CHECK.holdMs) return this.stepState(m, now, gain);

    // The movement was seen and held.
    this.done.push({ step, startMs: Math.round(this.stepStart), endMs: Math.round(now), gain: round3(this.holdWeakest) });
    if (step === 'side_a') this.sideDir = dir;
    if (step === 'up') this.pitchDir = dir;
    this.holdStart = null;
    this.holdWeakest = Infinity;
    this.index += 1;
    if (this.index >= FACE_STEPS.length) return { phase: 'passed' };
    this.stepStart = now;
    return this.stepState(m, now, 0);
  }
}
