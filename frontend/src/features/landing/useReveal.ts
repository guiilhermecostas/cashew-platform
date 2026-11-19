import { useLayoutEffect, type CSSProperties, type RefObject } from 'react';

/**
 * Sections fade and slide in as they scroll into view. Progressive enhancement, in this order of importance:
 *  1. content is visible by default (the stylesheet hides nothing on its own);
 *  2. only elements that are still BELOW the fold when the page appears get `data-reveal-state="pending"` (the stylesheet then hides them), and an
 *     IntersectionObserver turns that into `"in"` (which plays the entrance) the first time they come into view;
 *  3. without IntersectionObserver (old browsers, jsdom), or when the person asked for reduced motion, nothing is touched and everything stays visible.
 * The markup says WHAT reveals with `data-reveal`; the children that move one after another carry `className="rv"` and `style={{ '--i': n }}` (the stagger).
 */
const SELECTOR = '[data-reveal]';
export const REVEAL_ATTRIBUTE = 'data-reveal-state';

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Arms every `[data-reveal]` element under `root`; returns the function that undoes it (everything visible again). */
export function startReveal(root: ParentNode): () => void {
  if (typeof IntersectionObserver === 'undefined' || prefersReducedMotion()) return () => undefined;
  const elements = Array.from(root.querySelectorAll<HTMLElement>(SELECTOR));
  const fold = window.innerHeight || document.documentElement.clientHeight;
  const below = elements.filter((el) => el.getBoundingClientRect().top > fold * 0.92);
  if (below.length === 0) return () => undefined;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.setAttribute(REVEAL_ATTRIBUTE, 'in');
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.06, rootMargin: '0px 0px -6% 0px' },
  );
  for (const el of below) {
    el.setAttribute(REVEAL_ATTRIBUTE, 'pending');
    observer.observe(el);
  }
  return () => {
    observer.disconnect();
    for (const el of below) el.removeAttribute(REVEAL_ATTRIBUTE);
  };
}

/** Runs `startReveal` on the children of `ref` once the page has its layout (before the first paint, so nothing flashes). */
export function useReveal(ref: RefObject<HTMLElement>): void {
  useLayoutEffect(() => {
    const root = ref.current;
    return root ? startReveal(root) : undefined;
  }, [ref]);
}

/** The position of a child in its group's entrance (`--i`): the stylesheet turns it into a delay. */
export const stagger = (index: number): CSSProperties => ({ '--i': index }) as CSSProperties;
