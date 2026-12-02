import { describe, expect, it } from 'vitest';
import { FACE_CHECK, FACE_LIMITS, FACE_STEPS, FaceMetaSchema } from '@cashew/shared';
import { buildMeta } from './meta';
import type { StepEvidence } from './movementCheck';

const evidence = (over: Partial<StepEvidence>[] = []): StepEvidence[] =>
  FACE_STEPS.map((step, i) => ({
    step,
    startMs: 1_200 + i * 2_000,
    endMs: 1_200 + i * 2_000 + 1_500,
    gain: FACE_CHECK.minGain[step] * 2,
    ...over[i],
  }));

describe('buildMeta: what the page vouches for about the recording', () => {
  it('an honest run gives exactly what the server accepts: version 2, the consent, the five movements with their gains', () => {
    const meta = buildMeta(evidence(), 12_000)!;
    expect(FaceMetaSchema.safeParse(meta).success).toBe(true);
    expect(meta).toMatchObject({ v: 2, consent: true, durationMs: 12_000 });
    expect(meta.steps.map((s) => s.step)).toEqual([...FACE_STEPS]);
  });

  it('fits in the header it travels in (600 characters)', () => {
    expect(JSON.stringify(buildMeta(evidence(), FACE_LIMITS.maxDurationSeconds * 1000)).length).toBeLessThanOrEqual(600);
  });

  it('rounds the duration to whole milliseconds and clamps it into the allowed range', () => {
    expect(buildMeta(evidence(), 12_000.6)!.durationMs).toBe(12_001);
    expect(buildMeta(evidence(), 99_000)!.durationMs).toBe(FACE_LIMITS.maxDurationSeconds * 1000);
    expect(buildMeta(evidence(), 100)!.durationMs).toBe(1_000);
  });

  it('is nothing at all when the evidence does not fit the contract: a movement below its minimum, missing or out of order', () => {
    expect(buildMeta(evidence([{ gain: 0.01 }]), 12_000)).toBeNull();
    expect(buildMeta(evidence().slice(0, 4), 12_000)).toBeNull();
    expect(buildMeta([...evidence()].reverse(), 12_000)).toBeNull();
    expect(buildMeta(evidence([{ gain: Number.NaN }]), 12_000)).toBeNull();
  });
});
