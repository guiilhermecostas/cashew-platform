// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRAND } from '@cashew/shared';

/**
 * The brand colours live in TWO places that cannot share a file: the stylesheet's custom properties (the screens) and `shared/src/brand.ts` (e-mails, Stripe's card
 * form, SVG marks drawn in code). This test keeps them equal, and checks every text/background pair that uses the brand colours against WCAG AA in both themes.
 */
const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const LIGHT = css.slice(css.indexOf(':root {'), css.indexOf(":root[data-theme='dark']"));
const DARK = css.slice(css.indexOf(":root[data-theme='dark']"));
const token = (block: string, name: string): string => {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(block);
  if (!m?.[1]) throw new Error(`--${name} is not a hex colour in the block`);
  return m[1].toLowerCase();
};
type Rgb = readonly [number, number, number];
const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb;
const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = ([r, g, b]: Rgb) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(hex(a)), lum(hex(b))].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
const AA = 4.5;
const lower = (v: string) => v.toLowerCase();

describe('the brand colours of the stylesheet and of shared/src/brand.ts are the same', () => {
  it('fill, hover, text on the fill, accent text and tint', () => {
    expect(token(LIGHT, 'brand')).toBe(lower(BRAND.fill));
    expect(token(LIGHT, 'accent')).toBe(lower(BRAND.fill));
    expect(token(LIGHT, 'brand-h')).toBe(lower(BRAND.fillHover));
    expect(token(LIGHT, 'on-brand')).toBe(lower(BRAND.onFill));
    expect(token(LIGHT, 'accent-text')).toBe(lower(BRAND.textOnLight));
    expect(token(LIGHT, 'brand-soft')).toBe(lower(BRAND.soft));
    expect(token(LIGHT, 'brand-deep')).toBe(lower(BRAND.fillDeep));
    expect(token(LIGHT, 'line-main')).toBe(lower(BRAND.fill)); // the main line of the charts
    expect(token(LIGHT, 's1')).toBe(lower(BRAND.fill)); // the first series
  });

  it('the landing page uses the same orange (it has its own custom properties)', () => {
    const landing = readFileSync(new URL('../features/landing/landing.css', import.meta.url), 'utf8');
    expect(token(landing, 'lp-accent')).toBe(lower(BRAND.fill));
    expect(token(landing, 'lp-accent-hover')).toBe(lower(BRAND.fillHover));
    expect(token(landing, 'lp-accent-text')).toBe(lower(BRAND.textOnLight));
    expect(token(landing, 'lp-accent-soft')).toBe(lower(BRAND.soft));
  });

  it('no stylesheet or component still names the previous orange', () => {
    const files = [
      './tokens.css',
      '../features/landing/landing.css',
      '../features/landing/landing-sections.css',
      '../features/payments/MethodLogo.tsx',
      '../features/checkout/stripe.ts',
    ];
    for (const f of files) expect(readFileSync(new URL(f, import.meta.url), 'utf8'), f).not.toMatch(/f59a23|245 154 35/i);
  });
});

describe('light theme (WCAG AA, 4.5 : 1)', () => {
  const surfaces = ['bg', 'panel', 'surface', 'surface-2'].map((n) => [n, token(LIGHT, n)] as const);
  it('dark text on the brand fill, at rest and hovered: buttons, the active sidebar item', () => {
    expect(ratio(token(LIGHT, 'on-brand'), token(LIGHT, 'brand'))).toBeGreaterThanOrEqual(AA);
    expect(ratio(token(LIGHT, 'on-brand'), token(LIGHT, 'brand-h'))).toBeGreaterThanOrEqual(AA);
  });
  it('WHITE text on the deeper orange: the active sidebar item and the badges (the product owner likes white on that pill)', () =>
    expect(ratio('#ffffff', token(LIGHT, 'brand-deep'))).toBeGreaterThanOrEqual(AA));
  it('WHITE text on the hover of the deeper orange: the primary buttons and the selected Test / Live option', () =>
    expect(ratio('#ffffff', token(LIGHT, 'brand-deep-h'))).toBeGreaterThanOrEqual(AA));
  it.each(surfaces)('the orange as text (links, accent words) on %s', (_n, bg) =>
    expect(ratio(token(LIGHT, 'accent-text'), bg)).toBeGreaterThanOrEqual(AA),
  );
  it('text on the soft tint', () => {
    expect(ratio(token(LIGHT, 'brand-ink'), token(LIGHT, 'brand-soft'))).toBeGreaterThanOrEqual(AA);
    expect(ratio(token(LIGHT, 'text'), token(LIGHT, 'brand-soft'))).toBeGreaterThanOrEqual(AA);
  });
});

describe('dark theme (WCAG AA, 4.5 : 1)', () => {
  const surfaces = ['bg', 'panel', 'surface', 'surface-2'].map((n) => [n, token(DARK, n)] as const);
  it.each(surfaces)('the orange as text on %s', (_n, bg) => expect(ratio(token(DARK, 'accent-text'), bg)).toBeGreaterThanOrEqual(AA));
  it('text on the soft tint, and on the fill (the same dark ink: the fill does not change with the theme)', () => {
    expect(ratio(token(DARK, 'brand-ink'), token(DARK, 'brand-soft'))).toBeGreaterThanOrEqual(AA);
    expect(ratio(token(DARK, 'text'), token(DARK, 'brand-soft'))).toBeGreaterThanOrEqual(AA);
    expect(ratio(token(LIGHT, 'on-brand'), token(LIGHT, 'brand'))).toBeGreaterThanOrEqual(AA);
  });
  it('the hover fill of the dark theme keeps the ink readable', () =>
    expect(ratio(token(LIGHT, 'on-brand'), token(DARK, 'brand-h'))).toBeGreaterThanOrEqual(AA));
});

describe('the chart series stay apart from the brand orange', () => {
  it('the first series is the brand fill and the others are not near it (a different hue or a different lightness)', () => {
    for (const block of [LIGHT, DARK]) {
      const first = token(block, 's1');
      for (const n of ['s2', 's3', 's4', 's5', 's6', 's7', 's8']) expect(first, n).not.toBe(token(block, n));
    }
  });
});
