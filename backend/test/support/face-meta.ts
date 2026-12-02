/**
 * What an honest capture page sends with a recording (version 2, ADR-0037): the five movements, in order, each with the gain it measured. A neutral pose first
 * (1.2 s), then every movement held for a moment; the gains are above the minimums of `FACE_CHECK` with room to spare.
 */
export const FACE_META = {
  v: 2,
  consent: true,
  durationMs: 12_000,
  steps: [
    { step: 'side_a', startMs: 1500, endMs: 3200, gain: 0.12 },
    { step: 'side_b', startMs: 3300, endMs: 5200, gain: 0.13 },
    { step: 'up', startMs: 5300, endMs: 7000, gain: 0.08 },
    { step: 'down', startMs: 7100, endMs: 8900, gain: 0.08 },
    { step: 'smile', startMs: 9000, endMs: 11_000, gain: 0.7 },
  ],
};
