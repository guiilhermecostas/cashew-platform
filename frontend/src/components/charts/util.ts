import { useEffect, useRef, useState } from 'react';
import { isShellAnimating, SHELL_SETTLED_EVENT } from '../../lib/shell';

/** "Nice" axis maximum (1, 2, 2.5, 5, 10 × 10^n). */
export function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/**
 * Axis maximum for COUNTS: four equal gridline steps that are whole numbers (1-9, then multiples of 5), so the ticks never read
 * 0 / 13 / 25 / 38 / 50.
 */
export function niceMaxInt(v: number): number {
  const need = Math.max(v, 1) / 4;
  return (need < 10 ? Math.ceil(need) : Math.ceil(need / 5) * 5) * 4;
}

/**
 * Observes an element's width (floored). Returns [ref, width]; width is 0 until measured.
 * Reads are coalesced to one per animation frame and paused while the sidebar animates (the chart is measured once,
 * when the shell settles) — re-rendering an SVG chart on every frame of a layout animation is what made it stutter.
 */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const read = () => setW(Math.floor(el.clientWidth));
    const schedule = () => {
      if (isShellAnimating() || raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        read();
      });
    };
    read();
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    window.addEventListener(SHELL_SETTLED_EVENT, read);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      window.removeEventListener(SHELL_SETTLED_EVENT, read);
    };
  }, []);
  return [ref, w];
}

/** Categorical series colours (CSS variables swap with the theme). */
export const SERIES_COLORS = ['var(--line-main)', 'var(--s1)', 'var(--s2)', 'var(--s4)', 'var(--s7)', 'var(--s5)'] as const;
export const seriesColor = (i: number) => SERIES_COLORS[i % SERIES_COLORS.length]!;
