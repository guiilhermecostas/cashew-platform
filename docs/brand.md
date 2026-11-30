# Brand: logo and colours

The logo is a red-orange cashew with a deep brown outline on a transparent background. The product's colours were taken from it (2026-11-30): before, the interface used a yellower amber that clashed with the logo.

## The logo

Files, sizes and how to regenerate them: [`frontend/src/assets/brand/README.md`](../frontend/src/assets/brand/README.md). The app's screens use ONE constant (`LOGO_SRC`, a hashed 128 px file); the favicon (64 px) and the e-mail logo (112 px) have fixed addresses in `frontend/public/`.
The logo in the sidebar (user panel and staff console) is 32 px.

## The colours

| Name                                 | Value                                              | Where                                                                        | Why this value                                                                           |
| ------------------------------------ | -------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Fill (`--brand`, `--accent`)         | `#F25A1D`                                          | Buttons, the "Test" switch, chart line and first series, highlights          | The hue of the logo's body (17°). Dark text on it is 5.5 : 1 (AA).                       |
| Fill, hover (`--brand-h`)            | `#E5531B` (dark theme `#FF7A45`)                   | Hover of the fill                                                            | Still AA with dark text (4.9 : 1).                                                       |
| Text on the fill (`--on-brand`)      | `#1A1205`                                          | Text and icons on the fill                                                   | **Never white** on this fill (3.4 : 1).                                                  |
| Deep fill (`--brand-deep`)           | `#D6420F`                                          | Surfaces that carry WHITE text: the active item of the sidebar, small badges | White on it is 4.5 : 1 (AA); the product owner likes the white-on-orange pill.           |
| Accent text (`--accent-text`)        | `#B5360B` (dark theme `#FF9163`)                   | Links, accent words                                                          | 6.0 : 1 on white, 5.1 : 1 on the page grey; the dark theme's is 8+ : 1 on every surface. |
| Tint (`--brand-soft`, `--brand-ink`) | `#FFEDE3` / `#A8330A` (dark `#2E140A` / `#FFA079`) | Chips, highlighted rows                                                      | AA text on the tint.                                                                     |

Neutrals, status colours (green / amber / red) and the other chart series are unchanged, except that the dark theme's chart series 4 and 6 moved away from the new orange (`#CAA24A`, `#E067A6`) so the series stay apart.

## One definition, checked

The e-mails (inline styles), Stripe's card form (it cannot read our CSS) and a few SVG marks need the colours as values: they come from [`shared/src/brand.ts`](../shared/src/brand.ts) (`BRAND`). The screens use the CSS custom properties in [`frontend/src/styles/tokens.css`](../frontend/src/styles/tokens.css); the landing page has its own in `landing.css`.
`frontend/src/styles/brand.test.ts` fails if any of them drifts from `BRAND`, if the previous orange comes back, or if a text/background pair falls below WCAG AA (light and dark themes); `landing.contrast.test.ts` does the same for the landing page.

To change the brand colour: edit `BRAND`, `tokens.css` (light and dark), and the landing tokens; run `npm test -w @cashew/frontend -- brand landing.contrast`: it names whatever is out of step or below AA.

E-mail buttons used white text on the old orange (2 : 1, unreadable); they now use `BRAND.onFill` like the others.
