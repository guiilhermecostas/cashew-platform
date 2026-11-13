/**
 * Layout-animation coordination for the app shell.
 *
 * The sidebar collapses by animating the grid columns, which re-lays-out the page every frame. Anything expensive that
 * reacts to size changes (charts re-rendering their SVG) must therefore sit still while it runs and measure ONCE when it
 * settles. The shell flags the transition on <html data-shell-anim> and fires SHELL_SETTLED_EVENT at the end.
 */
export const SHELL_SETTLED_EVENT = 'cw:shell-settled';
/** Slightly longer than the CSS transition (0.22 s) so the settle event always fires after the last frame. */
const SETTLE_MS = 260;

let timer: number | undefined;

/** Call right before changing the sidebar state. Safe to call repeatedly (rapid toggles extend the window). */
export function beginShellAnimation(): void {
  const root = document.documentElement;
  root.dataset.shellAnim = '1';
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    delete root.dataset.shellAnim;
    window.dispatchEvent(new Event(SHELL_SETTLED_EVENT));
  }, SETTLE_MS);
}

export const isShellAnimating = (): boolean => typeof document !== 'undefined' && document.documentElement.dataset.shellAnim === '1';
