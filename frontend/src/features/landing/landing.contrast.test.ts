// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Every text/background pair of the landing page against WCAG 2.2 AA: 4.5 : 1 for all text (large text would only need 3 : 1; we do not rely on it).
 * The colours are read from the stylesheets themselves, so the test and the page cannot drift apart; the few colours that are written inline in a rule
 * (the status tags of the feature cards, the phone) are listed here next to the rule they come from.
 */
const css = ['./landing.css', './landing-sections.css', './landing-dark.css']
  .map((f) => readFileSync(new URL(f, import.meta.url), 'utf8'))
  .join('\n');
const token = (name: string): string => {
  const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(css);
  if (!m?.[1]) throw new Error(`--${name} is not in the landing stylesheets`);
  return m[1].trim();
};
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
const T = (name: string) => hex(token(name));
const WHITE: Rgb = [255, 255, 255];
const AA = 4.5;

describe('the tokens are the ones the page uses', () => {
  it('reads sane values from the CSS', () => {
    for (const n of [
      'lp-ink',
      'lp-ink-2',
      'lp-ink-3',
      'lp-bg-weak',
      'lp-accent',
      'lp-accent-text',
      'lp-accent-soft',
      'lp-accent-hi',
      'lp-dark',
      'lp-dark-2',
      'lp-on-dark',
      'lp-on-dark-2',
      'lp-on-dark-3',
      'lp-good',
      'lp-bad',
    ])
      expect(token(n), n).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe('text on the light surfaces', () => {
  const surfaces: Array<[string, Rgb]> = [
    ['white', WHITE],
    ['the warm-grey hero and panels', T('lp-bg-weak')],
    ['the half-white header pill over the hero', over(0.5, WHITE, T('lp-bg-weak'))],
    ["the dashboard picture's frame", over(0.55, WHITE, T('lp-bg-weak'))],
  ];
  describe.each(surfaces)('on %s', (_name, bg) => {
    it.each([
      ['ink (headings, body)', 'lp-ink'],
      ['secondary ink (lead text)', 'lp-ink-2'],
      ['captions', 'lp-ink-3'],
      ['orange as text (accent words, links)', 'lp-accent-text'],
      ['green (positive figures)', 'lp-good'],
      ['red (negative figures)', 'lp-bad'],
    ])('%s reaches AA', (_label, name) => expect(ratio(T(name), bg)).toBeGreaterThanOrEqual(AA));
  });

  it('the orange pills and chips keep their ink readable', () => {
    expect(ratio(T('lp-ink'), T('lp-accent-soft'))).toBeGreaterThanOrEqual(AA); // the active tab of the picture, the chips of the feature cards
    expect(ratio(T('lp-ink-2'), T('lp-accent-soft'))).toBeGreaterThanOrEqual(AA);
  });
});

describe('the buttons', () => {
  it('ink on the orange button, at rest and hovered', () => {
    expect(ratio(T('lp-ink'), T('lp-accent'))).toBeGreaterThanOrEqual(AA);
    expect(ratio(T('lp-ink'), hex(token('lp-accent-hover')))).toBeGreaterThanOrEqual(AA);
  });
  it("the sidebar's active item of the picture (ink on orange)", () =>
    expect(ratio(T('lp-ink'), T('lp-accent'))).toBeGreaterThanOrEqual(AA));
});

describe('the dark surfaces (the calculator and the footer)', () => {
  const dark = T('lp-dark');
  const card = over(0.08, WHITE, dark); // the translucent cards of the calculator
  const tabHover = over(0.08, WHITE, card);
  const surfaces: Array<[string, Rgb]> = [
    ['the panel', dark],
    ['a raised surface', T('lp-dark-2')],
    ['a calculator card', card],
    ['a hovered tab', tabHover],
  ];
  describe.each(surfaces)('on %s', (_name, bg) => {
    it.each([
      ['white', 'lp-on-dark'],
      ['soft white (sub-heading, links)', 'lp-on-dark-2'],
      ['dim white (notes, never below 14px)', 'lp-on-dark-3'],
      ['orange (the result, the accent words)', 'lp-accent-hi'],
    ])('%s reaches AA', (_label, name) => expect(ratio(T(name), bg)).toBeGreaterThanOrEqual(AA));
  });
  it('the selected tab: ink on white', () => expect(ratio(T('lp-ink'), WHITE)).toBeGreaterThanOrEqual(AA));
});

describe('the feature cards (inline colours of landing-sections.css)', () => {
  const base = hex('#2a221a'); // the darker end of the card gradient
  const glow = over(0.38, hex('#f59a23'), base); // the brightest point of the orange glow
  const box = over(0.08, WHITE, glow); // a translucent box on top of it
  const tag = over(0.12, WHITE, glow);
  it.each([
    ['white title on the glow', WHITE, glow],
    ['white text in a box on the glow', WHITE, box],
    ['soft white mono text in a box', hex('#f1ede8'), box],
    ['white on a neutral tag', WHITE, tag],
    ['green tag: #dcfce7 on #14532d', hex('#dcfce7'), hex('#14532d')],
    ['amber tag: #fde7c4 on #78350f', hex('#fde7c4'), hex('#78350f')],
    ['the chip: ink on the soft orange', T('lp-ink'), T('lp-accent-soft')],
  ])('%s', (_label, fg, bg) => expect(ratio(fg, bg)).toBeGreaterThanOrEqual(AA));
});

describe('the phone with the chat', () => {
  const screen = hex('#1c1a18');
  it.each([
    ['message on its bubble', WHITE, hex('#2f2c29')],
    ['reply on the screen', hex('#e7e2dc'), screen],
    ['status bar on the screen', WHITE, screen],
  ])('%s', (_label, fg, bg) => expect(ratio(fg, bg)).toBeGreaterThanOrEqual(AA));
});

describe('the final call', () => {
  it('ink text sits on every point of the gradient; the orange words of the heading sit in its light upper half (the bottom is only the picture)', () => {
    for (const bg of ['#ffffff', '#fff7ea', '#ffe9c7'] as const) {
      expect(ratio(T('lp-ink'), hex(bg))).toBeGreaterThanOrEqual(AA);
      expect(ratio(T('lp-ink-2'), hex(bg))).toBeGreaterThanOrEqual(AA);
    }
    for (const bg of ['#ffffff', '#fff7ea'] as const) expect(ratio(T('lp-accent-text'), hex(bg))).toBeGreaterThanOrEqual(AA);
  });
});
