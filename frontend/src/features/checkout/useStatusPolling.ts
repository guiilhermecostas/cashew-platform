import { useEffect, useState } from 'react';
import { fetchCheckoutStatus, type CheckoutStatusDto } from './api';

export const POLL_INTERVAL_MS = 2000;
export const POLL_MAX_MS = 60_000;

export type PollState = { phase: 'checking' } | { phase: 'done'; result: CheckoutStatusDto } | { phase: 'timeout' };

/** A session is settled (for our purposes) once it has an outcome: it is no longer `open`. */
export const isFinal = (s: CheckoutStatusDto['status']) => s !== 'open';

/**
 * Polls our own status endpoint (never trusts query params such as `redirect_status`) every 2 s for at most ~60 s.
 * Network errors are tolerated: the next tick simply tries again. After the limit the caller shows "still processing".
 */
export function useStatusPolling(id: string, interval = POLL_INTERVAL_MS, maxMs = POLL_MAX_MS): PollState {
  const [state, setState] = useState<PollState>({ phase: 'checking' });
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ctrl = new AbortController();
    const maxTicks = Math.floor(maxMs / interval);
    setState({ phase: 'checking' });
    const tick = async (n: number) => {
      try {
        const r = await fetchCheckoutStatus(id, ctrl.signal);
        if (stopped) return;
        if (isFinal(r.status)) {
          setState({ phase: 'done', result: r });
          return;
        }
      } catch {
        if (stopped) return;
      }
      if (n >= maxTicks) {
        setState({ phase: 'timeout' });
        return;
      }
      timer = setTimeout(() => void tick(n + 1), interval);
    };
    void tick(0);
    return () => {
      stopped = true;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [id, interval, maxMs]);
  return state;
}
