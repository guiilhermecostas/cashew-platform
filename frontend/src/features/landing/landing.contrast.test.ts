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
const css = ['./WelcomePage.css', './Showpiece.css', './LandingSections.css']
  .map((f) => readFileSync(new URL(f, import.meta.url), 'utf8'))
  .join('\n');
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

/**
 * The page UNDER the hero. Every text colour is checked against every background it can sit on, and the backgrounds are built from the same numbers the
 * stylesheet uses: the page, the orange glows (at most --lp-glow-a behind any text), the translucent cards (and their hover state with the spotlight),
 * the code windows, the mock checkout and the glass band of the closing call to action. The tokens come from the CSS files, so a change shows up here.
 */
describe('landing sections contrast (WCAG AA)', () => {
  const PAGE = hex(token('lp-bg'));
  const DEEP = hex(token('lp-bg-deep'));
  const WHITE: Rgb = [255, 255, 255];
  const ORANGE: Rgb = [245, 154, 35];
  const YELLOW: Rgb = [234, 179, 8];
  const num = (name: string) => Number(token(name));

  const GLOW = over(num('lp-glow-a'), ORANGE, PAGE);
  const CARD = over(num('lp-card-a'), WHITE, GLOW);
  const CARD_HOVER = over(0.09, ORANGE, over(num('lp-card-hover-a'), WHITE, GLOW)); // plus the spotlight
  const BAR = over(0.03, WHITE, DEEP); // the title bar of a code window
  const TAB_ON = over(0.08, WHITE, BAR);
  const CHECKOUT = hex('#1b1c20'); // the lightest point of the mock checkout's gradient (Showpiece.css)
  const CHECKOUT_FIELD = over(0.04, WHITE, CHECKOUT);
  const CHIP = over(0.04, WHITE, CARD);
  const CHIP_ON = over(0.14, ORANGE, CHECKOUT);
  // the closing band: the brightest the page can be behind it is the glows peeking out (orange 38%, yellow 28%), then the glass tint on top
  const BEHIND_BAND = over(0.28, YELLOW, over(0.38, ORANGE, PAGE));
  // the band is frosted glass: the dark tint of the stylesheet plus the sheen of GlassSurface (white, 18% at most; GlassSurface.css)
  const BAND = over(0.18, WHITE, over(num('lp-cta-fallback-tint'), [14, 15, 17], BEHIND_BAND));

  const on = (name: string, text: Rgb, backgrounds: Array<[string, Rgb]>, min = 4.5) =>
    it.each(backgrounds)(`${name} on %s is at least ${min}:1`, (_label, bg) => {
      expect(ratio(text, bg)).toBeGreaterThanOrEqual(min);
    });

  describe('headings and copy on the page, its glows and the cards', () => {
    const SURFACES: Array<[string, Rgb]> = [
      ['the page', PAGE],
      ['the orange glow', GLOW],
      ['a card', CARD],
      ['a hovered card', CARD_HOVER],
      ['a chip', CHIP],
    ];
    on('headings (--lp-text)', hex(token('lp-text')), SURFACES);
    on('list items (--lp-text-2)', hex(token('lp-text-2')), SURFACES);
    on('secondary copy (--lp-soft)', hex(token('lp-soft')), SURFACES);
    on('labels and captions (--lp-dim)', hex(token('lp-dim')), SURFACES);
    on('eyebrows and tags (--lp-accent)', hex(token('lp-accent')), SURFACES);
    on('footer links hover (--lp-accent-hi)', hex(token('lp-accent-hi')), [['the page', PAGE]]);
  });

  describe('code', () => {
    const WINDOWS: Array<[string, Rgb]> = [
      ['a code window', DEEP],
      ['its title bar', BAR],
      ['a selected tab', TAB_ON],
    ];
    on('plain code', hex(token('lp-code-text')), WINDOWS);
    on('strings (--lp-warm)', hex(token('lp-warm')), WINDOWS);
    on('keys and headers (--lp-accent)', hex(token('lp-accent')), WINDOWS);
    on('numbers and paths', hex(token('lp-code-num')), WINDOWS);
    on('keywords and flags', hex(token('lp-code-kw')), WINDOWS);
    on('punctuation and comments', hex(token('lp-code-pun')), WINDOWS);
    on('the labels of the bar (--lp-dim)', hex(token('lp-dim')), WINDOWS);
    on('the tab names (--lp-dim)', hex(token('lp-dim')), [['the title bar', BAR]]);
    on('the title of the bar (--lp-text-2)', hex(token('lp-text-2')), [['the title bar', BAR]]);
  });

  describe('the mock of the hosted checkout', () => {
    on('the shop, the amount and the chips (--lp-text)', hex(token('lp-text')), [
      ['the panel', CHECKOUT],
      ['the selected chip', CHIP_ON],
    ]);
    on('the chips (--lp-text-2)', hex(token('lp-text-2')), [['the panel', CHECKOUT]]);
    on('captions and labels (--lp-soft)', hex(token('lp-soft')), [['the panel', CHECKOUT]]);
    on('the placeholder text of the fields (--lp-dim)', hex(token('lp-dim')), [['a field', CHECKOUT_FIELD]]);
    on(
      'the "Pay" label on the orange button',
      [26, 18, 5],
      [
        ['the left end', ORANGE],
        ['the right end', hex('#ffb347')],
      ],
    );
  });

  describe('the closing glass band', () => {
    const WORST: Array<[string, Rgb]> = [['frosted glass over the brightest glows', BAND]];
    on('the headline (--lp-text)', hex(token('lp-text')), WORST);
    on('the paragraph (--lp-text-2)', hex(token('lp-text-2')), WORST);
    on('the label of the secondary button (white) on its fill', WHITE, [['frosted glass', over(0.13, WHITE, BAND)]]);
    on(
      'the label of the animated primary button',
      [26, 18, 5],
      [
        ['the orange end', ORANGE],
        ['the light end of the sheen', hex('#ffc15e')],
      ],
    );
  });

  it('keeps the glows quiet: the tokens stay within sane bounds', () => {
    expect(num('lp-glow-a')).toBeLessThanOrEqual(0.2);
    expect(num('lp-card-a')).toBeLessThan(num('lp-card-hover-a'));
    expect(num('lp-cta-fallback-tint')).toBeGreaterThanOrEqual(0.4);
  });
});
