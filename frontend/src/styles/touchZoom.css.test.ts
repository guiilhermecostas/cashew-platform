// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Filling a form on a phone must not zoom the page (ADR-0044): read from the stylesheet and from the page that holds it. */
const base = readFileSync(new URL('./base.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const block = (() => {
  const start = base.indexOf('@media (pointer: coarse) {');
  if (start < 0) throw new Error('no touch block');
  let depth = 0;
  for (let i = base.indexOf('{', start); i < base.length; i++) {
    if (base[i] === '{') depth++;
    if (base[i] === '}' && --depth === 0) return base.slice(start, i + 1);
  }
  throw new Error('unbalanced');
})();

describe('fields on a touch screen', () => {
  it('every text field, select and text area is at least 16px (what Safari on the iPhone needs not to zoom), and a larger one stays larger', () => {
    expect(block).toMatch(/input:not\(/);
    expect(block).toMatch(/\bselect,/);
    expect(block).toMatch(/\btextarea\b/);
    expect(block).toMatch(/font-size:\s*max\(16px,\s*1em\)\s*!important/);
  });

  it('the fields that are not text (check boxes, radios, buttons, files…) are left out of it', () => {
    const selector = /input:not\(([^)]*)\)/.exec(block)![1]!;
    for (const type of ['checkbox', 'radio', 'range', 'file', 'button', 'submit', 'reset', 'color', 'hidden', 'image'])
      expect(selector).toContain(`[type='${type}']`);
    for (const text of ['text', 'email', 'password', 'tel', 'number', 'search', 'url']) expect(selector).not.toContain(`'${text}'`);
  });

  it('removes the double-tap zoom on controls, without taking pinch-zoom away from anybody', () => {
    expect(block).toMatch(/touch-action:\s*manipulation/);
    expect(html).not.toMatch(/maximum-scale|user-scalable/i); // the page itself can always be zoomed (accessibility)
    expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1"');
  });

  it('no stylesheet shrinks a field below 16px with !important, which this rule could not beat', () => {
    const dir = new URL('../', import.meta.url);
    const walk = (u: URL): string[] =>
      readdirSync(u, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(new URL(`${e.name}/`, u)) : e.name.endsWith('.css') ? [new URL(e.name, u).pathname] : [],
      );
    for (const file of walk(dir).filter((f) => !f.endsWith('/styles/base.css'))) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(css.match(/(?:input|select|textarea|\.control)[^{}]*\{[^}]*font-size:[^;}]*!important/g) ?? [], file).toEqual([]);
    }
  });
});
