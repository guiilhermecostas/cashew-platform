/**
 * The brand colours that CANNOT come from the stylesheet: e-mail clients read inline styles only, Stripe's card form takes its colours as values, and a few
 * SVG marks are drawn in code. The app's own screens use the CSS custom properties in `frontend/src/styles/tokens.css`; a test keeps the two in step
 * (`frontend/src/styles/brand.test.ts`), so a colour is changed here and in tokens.css and nowhere else.
 *
 * The orange is the one in the logo (`frontend/src/assets/brand/`: a red-orange cashew with a deep brown outline), chosen so that dark text on it reaches WCAG AA
 * (ink on the fill 5.5 : 1) and the same hue as TEXT on light surfaces reaches AA too (6.0 : 1 on white).
 */
export const BRAND = {
  /** Buttons, the active item of the sidebar, highlights: dark text (`onFill`) on top. */
  fill: '#F25A1D',
  /** The fill when the pointer is over it (light theme). Still AA with `onFill`. */
  fillHover: '#E5531B',
  /** Text and icons ON the fill. Never white: white on this orange is below AA. */
  onFill: '#1A1205',
  /** The deeper orange for surfaces that carry WHITE text (the active item of the sidebar, small badges): white on it reaches AA (4.5 : 1). */
  fillDeep: '#D6420F',
  /** The orange as text on white and light grey surfaces (links, accent words): AA. */
  textOnLight: '#B5360B',
  /** A soft tint of the orange for chips and highlighted rows. */
  soft: '#FFEDE3',
} as const;
