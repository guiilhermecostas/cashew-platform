// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HEADER_GLASS } from './headerGlass';

/**
 * The text of the dark hero sits over an ANIMATED background, so its contrast is checked against the worst background it can have, not against one
 * frame. The colours are read from WelcomePage.css itself, so the test and the page cannot drift apart.
 *
 * Worst case: the animation can at most reach the brightest colour of its ramp (yellow #eab308 plus grain); to be safe on top of that we also test PURE WHITE
 * behind the scrim, which no frame can exceed. WCAG 2.2 AA: 4.5 : 1 for text under 24 px (large text only needs 3 : 1; we do not rely on it).
 */
const css = readFileSync(new URL('./WelcomePage.css', import.meta.url), 'utf8');
const token = (name: string): string => {
  const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(css);
  if (!m?.[1]) throw new Error(`--${name} is not in WelcomePage.css`);
  return m[1].trim();
};
const BASE = [14, 15, 17] as const; // the dark colour of the scrims (rgb(14 15 17 / …) in the CSS)
type Rgb = readonly [number, number, number];
const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb;
const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = ([r, g, b]: Rgb) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
/** `fg` composited over `bg` with opacity `alpha` (sRGB, like the browser). */
const over = (alpha: number, fg: Rgb, bg: Rgb): Rgb => fg.map((c, i) => c * alpha + (bg[i] as number) * (1 - alpha)) as unknown as Rgb;

const WORST: Array<[string, Rgb]> = [
  ['pure white', [255, 255, 255]],
  ['brightest yellow of the ramp', [253, 224, 71]],
  ['orange of the ramp', [249, 115, 22]],
];

describe('landing hero contrast (WCAG AA)', () => {
  it('reads sane values from the CSS', () => {
    expect(token('lp-scrim')).toMatch(/^0?\.\d+$/);
    expect(token('lp-glass-fallback-tint')).toMatch(/^0?\.\d+$/);
    expect(HEADER_GLASS.tint).toBeGreaterThan(0);
    expect(HEADER_GLASS.tint).toBeLessThanOrEqual(1);
    expect(token('lp-text')).toMatch(/^#[0-9a-f]{6}$/i);
  });

  describe.each(WORST)('over %s behind the text scrim', (_name, worst) => {
    const behind = over(Number(token('lp-scrim')), BASE, worst);
    it.each([
      ['headline', 'lp-text', 4.5],
      ['lead paragraph', 'lp-text-2', 4.5],
    ])('%s (--%s) is at least %d:1', (_label, name, min) => {
      expect(ratio(hex(token(name)), behind)).toBeGreaterThanOrEqual(min as number);
    });
    it('the outline button text (white) stays readable on its own translucent fill', () => {
      const fill = over(0.08, [255, 255, 255], behind);
      expect(ratio(hex(token('lp-text')), fill)).toBeGreaterThanOrEqual(4.5);
    });
  });

  // Two looks of the header glass: where the browser bends the light the tint is black (GlassSurface in a dark colour scheme), elsewhere it is frosted
  // with the dark tint of the stylesheet.
  const GLASS: Array<[string, (worst: Rgb) => Rgb]> = [
    ['bending glass (Chromium)', (worst) => over(HEADER_GLASS.tint, [0, 0, 0], worst)],
    ['frosted glass (Safari, Firefox)', (worst) => over(Number(token('lp-glass-fallback-tint')), BASE, worst)],
  ];
  describe.each(WORST)('over %s behind the header glass', (_name, worst) => {
    describe.each(GLASS)('%s', (_look, behindOf) => {
      const behind = behindOf(worst);
      it.each([
        ['links', 'lp-on-dark-2'],
        ['brand', 'lp-on-dark'],
      ])('%s (--%s) is at least 4.5:1', (_label, name) => {
        expect(ratio(hex(token(name)), behind)).toBeGreaterThanOrEqual(4.5);
      });
    });
    it('the orange "Create account" button keeps its dark label (the button is opaque)', () => {
      expect(ratio([26, 18, 5], [245, 154, 35])).toBeGreaterThanOrEqual(4.5); // --on-brand on --brand (tokens.css)
    });
  });
});
