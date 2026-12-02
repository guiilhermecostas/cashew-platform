import { describe, expect, it } from 'vitest';
import { FACE_CHECK, FACE_LIMITS, FACE_STEPS, FaceMetaSchema } from '@cashew/shared';
import { MovementCheck, NEUTRAL_TIMEOUT_MS, type CheckState } from './movementCheck';
import { measureFace, type Measurement } from './metrics';
import { mesh } from './meshFixture';

const FRAME = 80; // ms: about 12 frames a second, what the page runs at
const m = (o: { yaw?: number; pitch?: number; smile?: number; size?: number; cx?: number } = {}): Measurement =>
  measureFace(mesh({ yaw: o.yaw ?? 0, pitch: o.pitch ?? 0.55, size: o.size, cx: o.cx }), o.smile ?? 0)!;

/** Drives a check with the same pose for `ms`, from `at`. Returns the state after the last frame and the time reached. */
function hold(check: MovementCheck, pose: Measurement | null, from: number, ms: number): { state: CheckState; at: number } {
  let state!: CheckState;
  let at = from;
  for (; at < from + ms; at += FRAME) state = check.feed(pose, at);
  return { state, at };
}

const NEUTRAL = m();
const SIDE = (sign: number) => m({ yaw: sign * 0.16 });
const PITCH = (sign: number) => m({ pitch: 0.55 + sign * 0.1 });
const SMILE = m({ smile: 0.85 });

/** A whole honest recording: neutral, then every movement held for 0.5 s, with the signs given. */
function honest(signs: { side: number; pitch: number } = { side: 1, pitch: -1 }) {
  const check = new MovementCheck();
  let r = hold(check, NEUTRAL, 0, 1_300);
  r = hold(check, SIDE(signs.side), r.at, 500);
  r = hold(check, NEUTRAL, r.at, 160);
  r = hold(check, SIDE(-signs.side), r.at, 500);
  r = hold(check, NEUTRAL, r.at, 160);
  r = hold(check, PITCH(signs.pitch), r.at, 500);
  r = hold(check, NEUTRAL, r.at, 160);
  r = hold(check, PITCH(-signs.pitch), r.at, 500);
  r = hold(check, NEUTRAL, r.at, 160);
  r = hold(check, SMILE, r.at, 500);
  return { check, ...r };
}

describe('a person who makes every movement', () => {
  it('passes, and the evidence is the five movements in order, each above its minimum and held long enough', () => {
    const { check, state } = honest();
    expect(state).toEqual({ phase: 'passed' });
    const ev = check.evidence()!;
    expect(ev.map((e) => e.step)).toEqual([...FACE_STEPS]);
    for (const e of ev) {
      expect(e.gain).toBeGreaterThanOrEqual(FACE_CHECK.minGain[e.step]);
      expect(e.endMs - e.startMs).toBeGreaterThanOrEqual(FACE_CHECK.holdMs);
    }
    expect(ev[0]!.startMs).toBeGreaterThanOrEqual(FACE_CHECK.neutralMs); // the neutral pose came first and lasted
    ev.slice(1).forEach((e, i) => expect(e.startMs).toBe(ev[i]!.endMs)); // each is asked the moment the previous one was seen
  });

  it('produces exactly what the server accepts (the shared contract)', () => {
    const { check, at } = honest();
    const meta = { v: 2, consent: true, durationMs: Math.round(at + 400), steps: check.evidence()! };
    expect(FaceMetaSchema.safeParse(meta).success).toBe(true);
  });

  it('passes whichever way the person turns first, because the check asks for OPPOSITE sides, not for a named one', () => {
    for (const signs of [
      { side: 1, pitch: -1 },
      { side: -1, pitch: -1 },
      { side: 1, pitch: 1 },
      { side: -1, pitch: 1 },
    ])
      expect(honest(signs).state, JSON.stringify(signs)).toEqual({ phase: 'passed' });
  });

  it('reports the WEAKEST frame of each hold, not the strongest', () => {
    const check = new MovementCheck();
    let r = hold(check, NEUTRAL, 0, 1_300);
    r = hold(check, m({ yaw: 0.2 }), r.at, 160);
    r = hold(check, m({ yaw: 0.11 }), r.at, FRAME); // the weakest frame, still above the minimum
    r = hold(check, m({ yaw: 0.2 }), r.at, 240);
    for (const pose of [SIDE(-1), PITCH(-1), PITCH(1), SMILE]) {
      r = hold(check, NEUTRAL, r.at, 160);
      r = hold(check, pose, r.at, 500);
    }
    expect(r.state).toEqual({ phase: 'passed' });
    expect(check.evidence()![0]!.gain).toBeCloseTo(0.11, 2);
  });
});

describe('a person who does not', () => {
  it('never passes and the check gives up on the first movement after the limit', () => {
    const check = new MovementCheck();
    let r = hold(check, NEUTRAL, 0, 1_300);
    r = hold(check, NEUTRAL, r.at, FACE_LIMITS.stepTimeoutSeconds * 1000);
    expect(r.state).toEqual({ phase: 'failed', reason: 'timeout', step: 'side_a' });
    expect(check.evidence()).toBeNull();
  });

  it('a movement that is too small does not count (a turn of 0.05 is not a turn)', () => {
    const check = new MovementCheck();
    let r = hold(check, NEUTRAL, 0, 1_300);
    r = hold(check, m({ yaw: FACE_CHECK.minGain.side_a - 0.04 }), r.at, 3_000);
    expect(r.state).toMatchObject({ phase: 'step', index: 0 });
  });

  it('a flicker of one frame does not count: the movement has to be held', () => {
    const check = new MovementCheck();
    let r = hold(check, NEUTRAL, 0, 1_300);
    r = hold(check, SIDE(1), r.at, FRAME); // one frame
    r = hold(check, NEUTRAL, r.at, 400);
    expect(r.state).toMatchObject({ phase: 'step', index: 0 });
    r = hold(check, SIDE(1), r.at, FRAME * 2); // two frames: still shorter than the hold
    r = hold(check, NEUTRAL, r.at, 400);
    expect(r.state).toMatchObject({ phase: 'step', index: 0 });
  });

  it('turning to the SAME side twice does not pass the second movement', () => {
    const check = new MovementCheck();
    let r = hold(check, NEUTRAL, 0, 1_300);
    r = hold(check, SIDE(1), r.at, 500);
    expect(r.state).toMatchObject({ phase: 'step', index: 1, step: 'side_b' });
    r = hold(check, SIDE(1), r.at, FACE_LIMITS.stepTimeoutSeconds * 1000);
    expect(r.state).toEqual({ phase: 'failed', reason: 'timeout', step: 'side_b' });
  });

  it('looking up twice does not pass the "down" movement', () => {
    const check = new MovementCheck();
    let r = hold(check, NEUTRAL, 0, 1_300);
    r = hold(check, SIDE(1), r.at, 500);
    r = hold(check, SIDE(-1), r.at, 500);
    r = hold(check, PITCH(-1), r.at, 500);
    expect(r.state).toMatchObject({ step: 'down' });
    r = hold(check, PITCH(-1), r.at, FACE_LIMITS.stepTimeoutSeconds * 1000);
    expect(r.state).toEqual({ phase: 'failed', reason: 'timeout', step: 'down' });
  });

  it('a smile cannot be skipped: the last movement needs the mouth', () => {
    const check = new MovementCheck();
    let r = hold(check, NEUTRAL, 0, 1_300);
    for (const pose of [SIDE(1), SIDE(-1), PITCH(-1), PITCH(1)]) r = hold(check, pose, r.at, 500);
    expect(r.state).toMatchObject({ phase: 'step', step: 'smile' });
    r = hold(check, m({ smile: 0.2 }), r.at, FACE_LIMITS.stepTimeoutSeconds * 1000);
    expect(r.state).toEqual({ phase: 'failed', reason: 'timeout', step: 'smile' });
  });

  it('a face that leaves the picture resets the hold and says so', () => {
    const check = new MovementCheck();
    let r = hold(check, NEUTRAL, 0, 1_300);
    r = hold(check, SIDE(1), r.at, 200);
    r = hold(check, null, r.at, FRAME);
    expect(r.state).toMatchObject({ phase: 'step', index: 0, hint: 'no_face' });
    r = hold(check, SIDE(1), r.at, 200); // the hold starts over: 200 ms is not enough
    expect(r.state).toMatchObject({ phase: 'step', index: 0 });
  });
});

describe('the neutral pose', () => {
  it('waits for a face, and says why while it cannot read one', () => {
    const check = new MovementCheck();
    expect(hold(check, null, 0, 400).state).toMatchObject({ phase: 'neutral', hint: 'no_face' });
    expect(hold(check, m({ size: 0.1 }), 400, 400).state).toMatchObject({ hint: 'too_far' });
    expect(hold(check, m({ size: 0.9 }), 800, 400).state).toMatchObject({ hint: 'too_near' });
    expect(hold(check, m({ cx: 0.9 }), 1_200, 400).state).toMatchObject({ hint: 'off_center' });
  });

  it('wants the head steady: a moving head is asked to hold still, and never becomes the zero of the movements', () => {
    const check = new MovementCheck();
    let at = 0;
    let state!: CheckState;
    for (; at < 2_500; at += FRAME) state = check.feed(m({ yaw: at % 320 < 160 ? 0.08 : -0.08 }), at);
    expect(state).toMatchObject({ phase: 'neutral', hint: 'hold_still' });
  });

  it('wants a neutral face: a smile during the neutral pose is not accepted as the zero', () => {
    const check = new MovementCheck();
    expect(hold(check, m({ smile: 0.8 }), 0, 2_500).state).toMatchObject({ phase: 'neutral', hint: 'hold_still' });
  });

  it('gives up after its time limit', () => {
    const check = new MovementCheck();
    expect(hold(check, null, 0, NEUTRAL_TIMEOUT_MS + 200).state).toEqual({ phase: 'failed', reason: 'neutral', step: null });
  });
});

describe('what the screen reads', () => {
  it('counts the seconds left for a movement down and never shows 0', () => {
    const check = new MovementCheck();
    const r = hold(check, NEUTRAL, 0, 1_300);
    expect(r.state).toMatchObject({ phase: 'step', secondsLeft: FACE_LIMITS.stepTimeoutSeconds });
    const late = hold(check, NEUTRAL, r.at, 9_000);
    expect(late.state).toMatchObject({ phase: 'step' });
    expect((late.state as { secondsLeft: number }).secondsLeft).toBeGreaterThanOrEqual(1);
  });

  it('shows how far along the movement is (0 to 1), so the person can see it working', () => {
    const check = new MovementCheck();
    let r = hold(check, NEUTRAL, 0, 1_300);
    r = hold(check, m({ yaw: FACE_CHECK.minGain.side_a / 2 }), r.at, FRAME);
    expect((r.state as { progress: number }).progress).toBeCloseTo(0.5, 1);
    r = hold(check, m({ yaw: 0.5 }), r.at, FRAME);
    expect((r.state as { progress: number }).progress).toBe(1);
  });

  it('stays passed or failed once it is: later frames change nothing', () => {
    const done = honest();
    expect(done.check.feed(m({ yaw: -0.5 }), done.at + 1_000)).toEqual({ phase: 'passed' });
    const failed = new MovementCheck();
    hold(failed, null, 0, NEUTRAL_TIMEOUT_MS + 200);
    expect(failed.feed(NEUTRAL, NEUTRAL_TIMEOUT_MS + 5_000)).toMatchObject({ phase: 'failed' });
    expect(failed.evidence()).toBeNull();
  });
});
