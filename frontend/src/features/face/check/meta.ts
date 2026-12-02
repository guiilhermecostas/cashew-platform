import { FACE_LIMITS, FaceMetaSchema, type FaceMeta } from '@cashew/shared';
import type { StepEvidence } from './movementCheck';

/**
 * What the page vouches for about the recording (version 2, ADR-0037): the five movements the check SAW, each with the weakest gain of its hold, and how long
 * the video is. Checked against the shared contract before it is sent, so the page never sends a recording the server would refuse for its form (`null` = it
 * does not fit: the caller treats it like a recorder failure and nothing is sent).
 */
export function buildMeta(evidence: readonly StepEvidence[], stoppedAtMs: number): FaceMeta | null {
  const durationMs = Math.min(FACE_LIMITS.maxDurationSeconds * 1000, Math.max(1_000, Math.round(stoppedAtMs)));
  const parsed = FaceMetaSchema.safeParse({ v: 2, consent: true, durationMs, steps: evidence.map((e) => ({ ...e })) });
  return parsed.success ? parsed.data : null;
}
