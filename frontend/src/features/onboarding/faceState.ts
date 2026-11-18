import { useEffect, useState } from 'react';
import type { FaceState, KycStateDto } from '@cashew/shared';
import { formatClock } from '../face/timeline';

export type FaceView = 'none' | 'sent' | 'opened' | 'expired' | 'recorded';

/**
 * What to show. The server's `expired` only appears once it looked; this screen can stay open past the 5 minutes, so a link whose time has gone is
 * shown as expired right away (the server still decides what is true: the next poll or send confirms it).
 */
export function faceView(face: FaceState, nowMs: number): FaceView {
  if ((face.status === 'sent' || face.status === 'opened') && face.expiresAt && Date.parse(face.expiresAt) <= nowMs) return 'expired';
  return face.status;
}

/** Whole seconds from now to `iso` (0 when it is past or null). */
export const secondsUntil = (iso: string | null, nowMs: number) => (iso ? Math.max(0, Math.ceil((Date.parse(iso) - nowMs) / 1000)) : 0);

export const clock = formatClock;

/** The application waits for the face verification: Brazilian, the feature is on, and the video has not arrived. */
export const waitsForFace = (kyc: KycStateDto): boolean => !!kyc.face?.required && kyc.face.status !== 'recorded';

/** The current time, refreshed every second while `active` (a countdown, a cooldown). */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}
