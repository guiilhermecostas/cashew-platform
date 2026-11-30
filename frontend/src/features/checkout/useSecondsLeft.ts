import { useEffect, useState } from 'react';

/** Seconds left until an ISO instant (never negative), ticking every second while `active`. Shared by the MB WAY and Pix waiting screens. */
export function useSecondsLeft(iso: string | null, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active, iso]);
  return iso ? Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000)) : 0;
}
