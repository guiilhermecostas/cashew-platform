import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Puts one element of the call (a person's picture, or a shared screen) on the whole screen. The browser's own full screen is used where it exists; where it
 * does not (Safari on an iPhone only does it for a bare `<video>`), the element is expanded to fill the window instead, so the button always does something.
 * Escape leaves either way. The audio is never touched: voices are played by the provider, so nothing is lost or doubled when a picture is expanded.
 */
interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}
interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

const nativeOf = (el: HTMLElement | null): boolean =>
  !!el && (typeof el.requestFullscreen === 'function' || 'webkitRequestFullscreen' in el);
const current = (): Element | null => {
  const d = document as FullscreenDocument;
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
};

export function useFullscreen(target: RefObject<HTMLElement | null>): { active: boolean; toggle: () => void } {
  const [active, setActive] = useState(false);
  /** True while the element is expanded by the page itself (no native full screen available). */
  const manual = useRef(false);

  const leave = useCallback(() => {
    if (manual.current) {
      manual.current = false;
      setActive(false);
      return;
    }
    const d = document as FullscreenDocument;
    if (!current()) return;
    void Promise.resolve(d.exitFullscreen ? d.exitFullscreen() : d.webkitExitFullscreen?.()).catch(() => undefined);
  }, []);

  const enter = useCallback(() => {
    const el = target.current as FullscreenElement | null;
    if (!el) return;
    const expand = () => {
      manual.current = true;
      setActive(true);
    };
    if (!nativeOf(el)) return expand();
    try {
      const p = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen?.();
      // Refused (a policy, a gesture that is too old): the picture is expanded in the page instead of nothing happening.
      void Promise.resolve(p).catch(expand);
    } catch {
      expand();
    }
  }, [target]);

  const toggle = useCallback(() => (active ? leave() : enter()), [active, enter, leave]);

  // The browser's own full screen changes without us (Escape, the system's gesture): follow it.
  useEffect(() => {
    const sync = () => {
      if (manual.current) return;
      setActive(!!target.current && current() === target.current);
    };
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, [target]);

  // Escape leaves the expanded picture (the browser handles it for the native one).
  useEffect(() => {
    if (!active || !manual.current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') leave();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, leave]);

  return { active, toggle };
}
