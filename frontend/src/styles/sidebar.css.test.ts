// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The look of the side menu, read from the stylesheet: every item is a pill, and the selected one is the deeper orange with white text. */
const css = readFileSync(new URL('./layouts.css', import.meta.url), 'utf8');
const rule = (selector: string): string => {
  const m = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m?.[1]) throw new Error(`no rule for ${selector}`);
  return m[1];
};

describe('the side menu stylesheet', () => {
  it('every item is fully rounded, tall enough to touch, and the selected one is white on the deeper orange', () => {
    const item = rule('.nav-link');
    expect(item).toMatch(/border-radius:\s*999px/);
    expect(item).toMatch(/height:\s*36px/);
    const on = rule('.nav-link.on,\n.nav-link.on:hover');
    expect(on).toMatch(/background:\s*var\(--brand-deep\)/);
    expect(on).toMatch(/color:\s*#fff/);
  });
});
