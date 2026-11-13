import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/** Sets document.title to "<title> · Cash.ew". */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    const prev = document.title;
    document.title = `${title} · Cash.ew`;
    return () => {
      document.title = prev;
    };
  }, [title]);
}

export function useMediaQuery(query: string): boolean {
  const [m, setM] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return m;
}

/** Counts down from `seconds` to 0. Call `start(n)` to (re)arm it. */
export function useCountdown(initial = 0) {
  const [left, setLeft] = useState(initial);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return { left, start: useCallback((n: number) => setLeft(Math.ceil(n)), []) };
}

/** localStorage-backed state for harmless UI preferences ONLY (never tokens/PII). Failures are swallowed. */
export function usePersistentState<T extends string>(key: string, initial: T, valid: readonly T[]): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem(key) as T | null;
      return s && valid.includes(s) ? s : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (n: T) => {
      setV(n);
      try {
        localStorage.setItem(key, n);
      } catch {
        /* storage unavailable */
      }
    },
    [key],
  );
  return [v, set];
}

/** Guards a submit handler against double submission; returns [run, pending]. */
export function useSubmit<A extends unknown[]>(fn: (...a: A) => Promise<void>): [(...a: A) => Promise<void>, boolean] {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const run = useCallback(
    async (...a: A) => {
      if (busy.current) return;
      busy.current = true;
      setPending(true);
      try {
        await fn(...a);
      } finally {
        busy.current = false;
        setPending(false);
      }
    },
    [fn],
  );
  return [run, pending];
}

/**
 * Calls `fn` once, `ms` after the LAST `call` (typing, picking dates). `flush(...)` runs it now and drops the pending call, `cancel()` drops it.
 * The latest `fn` is always used and a pending call is dropped on unmount. The returned object is stable (safe in effect dependencies).
 */
export function useDebouncedCallback<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  const latest = useRef(fn);
  latest.current = fn;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  useEffect(() => cancel, [cancel]);
  const call = useCallback(
    (...a: A) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = undefined;
        latest.current(...a);
      }, ms);
    },
    [ms],
  );
  const flush = useCallback(
    (...a: A) => {
      cancel();
      latest.current(...a);
    },
    [cancel],
  );
  return useMemo(() => ({ call, flush, cancel }), [call, flush, cancel]);
}
