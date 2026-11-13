import { useSyncExternalStore } from 'react';

/** Light is the default; the OS colour scheme is intentionally ignored. The choice is persisted. */
export type ThemePref = 'light' | 'dark';
const KEY = 'cw.theme';
const listeners = new Set<() => void>();

export function getThemePref(): ThemePref {
  try {
    return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}
export function applyTheme(pref: ThemePref = getThemePref()) {
  document.documentElement.setAttribute('data-theme', pref);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', pref === 'dark' ? '#0a0a0a' : '#ececec');
}
export function setThemePref(pref: ThemePref) {
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    /* storage unavailable */
  }
  applyTheme(pref);
  listeners.forEach((l) => l());
}
export function useTheme(): [ThemePref, (p: ThemePref) => void] {
  const pref = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getThemePref,
    () => 'light' as ThemePref,
  );
  return [pref, setThemePref];
}
