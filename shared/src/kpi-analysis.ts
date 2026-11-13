/** Small pure analyses over the KPI distributions, shared by the API (insights) and the web app (highlights). */

export interface HourWindow {
  /** First hour of the window, 0-23. */
  start: number;
  /** Hour after the last one, 1-24 (the window never wraps past midnight). */
  end: number;
  /** Sum of the values inside the window. */
  total: number;
}

/**
 * The `size` consecutive hours with the highest (`max`) or lowest (`min`) total. Ties go to the earliest window.
 * Returns null when every hour is 0 (nothing to highlight).
 */
export function hourWindow(values: readonly number[], size: number, pick: 'max' | 'min'): HourWindow | null {
  if (values.length < size || values.every((v) => v === 0)) return null;
  let best: HourWindow | null = null;
  for (let start = 0; start + size <= values.length; start++) {
    let total = 0;
    for (let i = start; i < start + size; i++) total += values[i]!;
    if (!best || (pick === 'max' ? total > best.total : total < best.total)) best = { start, end: start + size, total };
  }
  return best;
}

/** Index of the largest value (first on ties), or -1 when all are 0. */
export function argMax(values: readonly number[]): number {
  let best = -1;
  let max = 0;
  values.forEach((v, i) => {
    if (v > max) {
      max = v;
      best = i;
    }
  });
  return best;
}

/** 14 → "14:00" (24 → "24:00" closes a window that ends at midnight). */
export const formatHour = (h: number): string => `${String(h).padStart(2, '0')}:00`;
