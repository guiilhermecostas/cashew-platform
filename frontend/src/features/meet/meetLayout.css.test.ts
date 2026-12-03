// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** How the call fills the window, read from the stylesheet: a big monitor gets big pictures, a phone keeps the 16:9 pictures and scrolls. */
const css = readFileSync(new URL('./meet.css', import.meta.url), 'utf8');
const desktop = (() => {
  const start = css.indexOf('@media (min-width: 861px) {');
  if (start < 0) throw new Error('no desktop block');
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  throw new Error('unbalanced');
})();
const ruleOf = (source: string, selector: string): string => {
  const m = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(source);
  if (!m?.[1]) throw new Error(`no rule for ${selector}`);
  return m[1];
};

describe('the call stylesheet', () => {
  it('the call page is not held in the 1320 px reading column: it uses the window, up to a very large screen', () => {
    expect(ruleOf(css, '.meet-app-main')).toMatch(/max-width:\s*1320px/); // the lobby and the home keep their reading width
    const wide = ruleOf(css, '.meet-app-main:has(.meet-call)');
    expect(wide).toMatch(/max-width:\s*min\(100%,\s*2560px\)/);
  });

  it('on a desktop window the call is as tall as the window and the pictures share exactly what is left', () => {
    expect(ruleOf(desktop, '.meet-call')).toMatch(/height:\s*calc\(100dvh/);
    expect(ruleOf(desktop, '.meet-grid')).toMatch(/height:\s*100%/);
    expect(ruleOf(desktop, '.meet-grid')).toMatch(/grid-auto-rows:\s*minmax\(0,\s*1fr\)/);
    expect(ruleOf(desktop, '.meet-tile')).toMatch(/aspect-ratio:\s*auto/);
    expect(ruleOf(desktop, '.meet-tile')).toMatch(/height:\s*100%/);
    expect(ruleOf(desktop, ".meet-grid[data-count='1']")).toMatch(/16\s*\/\s*9/); // one person: as large as the height allows, never wider than 16:9 of it
    expect(ruleOf(desktop, '.meet-panel')).toMatch(/max-height:\s*none/);
  });

  it('a phone or a small window is untouched: the pictures keep their shape and the call grows with its content', () => {
    expect(ruleOf(css, '.meet-tile')).toMatch(/aspect-ratio:\s*16\s*\/\s*9/);
    expect(ruleOf(css, '.meet-call')).toMatch(/min-height:\s*calc\(100dvh/);
    expect(ruleOf(css, '.meet-call')).not.toMatch(/[^-]height:\s*calc/); // a fixed height only exists inside the desktop block
    expect(css).toMatch(/@media \(max-width: 860px\)\s*\{\s*\.meet-grid\[data-count\]/);
  });

  it('the call is a column (head, pictures, bar): rows no longer depend on how many optional banners are shown', () => {
    const call = ruleOf(css, '.meet-call');
    expect(call).toMatch(/display:\s*flex/);
    expect(call).toMatch(/flex-direction:\s*column/);
    expect(ruleOf(css, '.meet-call > .meet-stage')).toMatch(/flex:\s*1 1 auto/);
  });
});
