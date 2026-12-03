// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The look of the Test / Live switch, read from the stylesheet: a fully rounded pill, a fully rounded thumb that slides with `transform` (never by animating
 * layout), and motion that the global reduced-motion rule switches off. A change that squares the corners or makes the thumb jump fails here.
 */
const css = readFileSync(new URL('./components.css', import.meta.url), 'utf8');
const base = readFileSync(new URL('./base.css', import.meta.url), 'utf8');
const rule = (selector: string): string => {
  const m = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m?.[1]) throw new Error(`no rule for ${selector}`);
  return m[1];
};

describe('the Test / Live switch stylesheet', () => {
  it('the pill, the thumb and both labels are 100% rounded', () => {
    expect(rule('.mode-switch')).toMatch(/border-radius:\s*999px/);
    expect(rule('.mode-switch::before')).toMatch(/border-radius:\s*999px/);
    expect(rule('.mode-switch .seg-btn,\n.mode-switch .tt')).toMatch(/border-radius:\s*999px/);
  });

  it('the thumb is half the pill, sits on the left for Test and moves one half to the right for Live', () => {
    expect(rule('.mode-switch')).toMatch(/grid-auto-columns:\s*1fr/); // two equal halves
    expect(rule('.mode-switch::before')).toMatch(/width:\s*calc\(\(100% - 2 \* var\(--thumb-gap\)\) \/ 2\)/);
    expect(rule('.mode-switch::before')).toMatch(/transform:\s*translateX\(0\)/);
    expect(rule(".mode-switch[data-active='live']::before")).toMatch(/transform:\s*translateX\(100%\)/);
  });

  it('it slides: the thumb animates `transform` only (no layout property), and the labels cross-fade their colour', () => {
    const thumb = rule('.mode-switch::before');
    expect(thumb).toMatch(/transition:\s*transform\s+0\.\d+s/);
    expect(thumb).not.toMatch(/transition:[^;]*\b(left|width|top|height|margin)\b/);
    expect(rule('.mode-switch .seg-btn')).toMatch(/transition:\s*color/);
  });

  it('the checked label has no background of its own (the thumb is it), and is WHITE on the deeper orange (the only orange white text is readable on)', () => {
    const checked = rule(".mode-switch .seg-btn[aria-checked='true']");
    expect(checked).toMatch(/background:\s*transparent/);
    expect(checked).toMatch(/color:\s*#fff/);
    expect(rule('.mode-switch::before')).toMatch(/background:\s*var\(--brand-deep\)/);
  });

  it('every button of the brand tone has white text on the deeper orange, at rest and hovered', () => {
    expect(rule('.btn-primary')).toMatch(/--btn-fg:\s*#fff/);
    expect(rule('.btn-primary')).toMatch(/--btn-bg:\s*var\(--brand-deep\)/);
    expect(rule(".btn-primary:hover:not(:disabled):not([aria-disabled='true'])")).toMatch(/--btn-bg:\s*var\(--brand-deep-h\)/);
    expect(rule(".seg-btn[aria-checked='true']")).toMatch(/color:\s*#fff/);
    expect(rule(".seg-btn[aria-checked='true']")).toMatch(/background:\s*var\(--brand-deep\)/);
  });

  it('motion is switched off when the person asks for less of it (the global rule covers every transition, pseudo-elements included)', () => {
    const reduced = base.slice(base.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\*::before/);
    expect(reduced).toMatch(/transition-duration:\s*0\.001ms\s*!important/);
  });
});
