# Landing page (`/welcome`)

What a visitor sees when they open the site bare: a short, honest page about what Cash.ew does (Pix in BRL, cards with Apple Pay and Google Pay in USD and EUR, MB WAY in EUR, a hosted checkout, a simple
API, signed webhooks, test mode). It is **one light page**: a warm-grey hero, white sections, one dark calculator panel and a dark footer, with one orange accent.

**Origin of the layout.** The product owner picked a reference landing page and asked for the same layout with Cash.ew's brand. What was taken from it is the **structure and the measures**: the floating
pill header, the left-aligned hero with the product picture under it, the 4-card row, the split sections, the rounded dark panel with a calculator, the staggered 4-card row, the FAQ and the two-row footer; the
container (1216 px), the heading scale (56 / 40 px, tracking −0.05em), the 48 px pill buttons, the radii (32 / 56 / 16 px) and the section paddings; and the typeface (**Fustat**, an open font, see
`frontend/src/assets/fonts/README.md`). What was **not** taken, on purpose: its words, logo, mascot, illustrations, photos, customer logos and testimonials, the numbers it states, and its font files. Every text
is Cash.ew's own, every picture is drawn here (HTML, CSS and SVG), and where the reference shows customers or people the page shows parts of the real product instead (see "What is on the page").

## Routes

| Address                                 | Who       | What happens                                                                                                                           |
| --------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                     | everybody | `IndexRedirect` (`frontend/src/app/guards.tsx`): signed in → `/home`; signed out → `/welcome`. The entry is **replaced** (Back works). |
| `/welcome`                              | everybody | The landing page. Public, lazy, outside the authenticated app; a signed-in person who opens it simply sees it.                         |
| `/login`, `/signup`, `/forgot-password` | guests    | Unchanged (`GuestOnly`). A protected deep link still goes to `/login?next=…`; sign-out still ends on `/login`.                         |

`/welcome` reads **no session** and makes **no API call** (like `/docs`: `isSessionlessPath` in `lib/session.tsx`), so a guest sees no 401 in the console.
Every link that leaves it is a plain `<a href>` (a full page load): the next page starts the app and reads the session as if it had been opened from the address bar.
Only the bare `/` probes the session, once, to decide where to go.

## Structure (top to bottom)

All of it is inside one `main` except the header and the footer. Measured on the reference at 1440 px and kept: header pill 1216 × 88 at `top: 24`, hero 917 px high, the 174 px strip, 4 cards of 280 × 262
with a 32 px gap, section padding 112 px (split sections), 72 px (features), 96 px (questions).

1. **Header** (`LandingHeader.tsx`): a pill with the brand, two menus (Payments, Developers: buttons with `aria-expanded`, closed by Escape, a click outside or leaving them), Pricing (the calculator),
   Docs, Sign in and a Create account button. On phones: the brand, the button and a menu button that opens a drawer with every link.
2. **Hero** (`h1`): an eyebrow, the headline, two lines of text, two buttons, and **the picture of the dashboard** (`DashboardMock.tsx`) cropped at the bottom of the hero.
3. **Methods strip**: Pix, Visa, Mastercard, Apple Pay, Google Pay, MB WAY (the marks of `features/payments/MethodLogo`).
4. **Statement** + 4 cards: "Pix, cards, MB WAY. One integration." and what each way to pay is for; a button to the calculator.
5. **Integrate the way you build**: the real `llms.txt` address with a labelled Copy button (`CopyField.tsx`), a phone with a chat, buttons to the documentation. No logos of AI products.
6. **A dashboard that speaks your language**: text and the dashboard picture cropped on the right.
7. **Calculator** (`Calculator.tsx`, id `calculator`): a dark panel; tabs Pix · Cards USD · Cards EUR · MB WAY; the amount (either decimal mark is understood); what you receive, the fee and the effective rate.
8. **Everything you need to go live**: four portrait cards that show real parts of the product (signed webhooks, test mode, the hosted checkout, the payment states). **There are no testimonials**: the
   reference has people there and Cash.ew has none to show.
9. **Support** (the real support address) and **Questions** (five answers, `<details>`), and the **final call**.
10. **Footer** (`LandingFooter.tsx`): six columns in two rows of links that all exist (documentation topics, legal pages, account pages), the copyright and the language select.

Landmarks: `header` (banner), one `main`, `footer` (contentinfo), a skip link, ONE `h1`, then `h2`s in order.

## The calculator is not a second price list

`feeCalc.ts` takes the platform's **default rates** (`FALLBACK_FEE_RATES` in `shared/src/fees.ts`, the constants the API falls back to and the staff console seeds the default rules with) and the platform's own
arithmetic (`computeFee`). A test asserts both. The page says that an account may have different rates. **If the default rates change, the calculator changes with them; if a merchant's price is
set, it is not the one shown here.** Today the Pix default is a placeholder (see `docs/pix.md`): set the real price in the staff console's Pricing and update `FALLBACK_FEE_RATES.BRL`.

## What is on the page (and what is not)

Only things the platform really does are claimed (see `docs/payments.md`, `docs/mbway.md`, `docs/pix.md`, `docs/webhooks.md`, `docs/security.md`). No customer logos, testimonials, statistics,
certifications, uptime or "approval in N days" claims; never the name of a card processor or of a payment partner (white-label guard in `WelcomePage.test.tsx`). The dashboard picture is an
**illustration with example data** and says so (`aria-hidden`, nothing in it can be focused).

## Files (`frontend/src/features/landing/`)

| File                                                                       | Role                                                                                                                                                                                                       |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WelcomePage.tsx`                                                          | The page: head, header, hero, footer. Loads `Sections` as a second chunk (it starts loading the moment the page runs).                                                                                     |
| `landing.css`                                                              | Palette (custom properties on `.landing`), the Fustat `@font-face`, layout primitives, buttons, the header pill, the hero, the dashboard picture.                                                          |
| `landing-sections.css`, `landing-dark.css`                                 | The sections on white; the calculator panel and the footer.                                                                                                                                                |
| `Sections.tsx`                                                             | **Second chunk**: strip, statement, AI split, dashboard split, calculator, closing. The reveal hook runs here.                                                                                             |
| `Closing.tsx`                                                              | The four portrait cards, support, questions and the final call.                                                                                                                                            |
| `Calculator.tsx`, `feeCalc.ts`                                             | The calculator and its pure logic (`calculate`, `parseTypedAmount`).                                                                                                                                       |
| `LandingHeader.tsx`, `LandingFooter.tsx`                                   | The pill with its menus and drawer; the footer. `DOC(topic)` builds `/docs?doc=<topic>` links (a test checks every topic exists).                                                                          |
| `DashboardMock.tsx`, `icons.tsx`, `CopyField.tsx`                          | The dashboard picture; the few inline glyphs; the copyable line.                                                                                                                                           |
| `useReveal.ts`, `useDocumentHead.ts`                                       | The entrance of sections (progressive enhancement, off under reduced motion); title, description and canonical while the page is open.                                                                     |
| `landing.contrast.test.ts`, `WelcomePage.test.tsx`, `feeCalc.test.ts`      | WCAG AA of every pair (read from the CSS), the page, and the calculator.                                                                                                                                   |
| `GradientASCII.*`, `GlassSurface.*`, `headerGlass.ts`, `gradientAscii*.ts` | **Not used by the page today.** The animated ASCII background and the glass pane of the previous design (from React Bits); kept, with their tests, as building blocks for the visual effects planned next. |

Texts: English in the code, Portuguese in `frontend/src/i18n/pt-BR/landing.ts` (every `t()` needs an entry: `npm run i18n:check`). Numbers and rates follow the language (`1,99%` in Portuguese).

## Design tokens (custom properties on `.landing`, `landing.css`)

`--lp-ink` / `--lp-ink-2` / `--lp-ink-3` (text, secondary, captions), `--lp-bg-weak` (hero, panels), `--lp-line`, `--lp-accent` (buttons, with ink text on top), `--lp-accent-text` (orange as text, AA on white),
`--lp-accent-soft` (pills), `--lp-accent-hi` (orange on the dark panel), `--lp-dark` / `--lp-dark-2` / `--lp-on-dark*` (calculator and footer), `--lp-good` / `--lp-bad`, the radii and `--lp-container`.
`landing.contrast.test.ts` reads them from the CSS: change a colour and the test tells you. `.landing` also sets the app's own tokens to light values, so shared components (the language select) look right
whatever theme the app is in. No blue anywhere.

## Responsive

Breakpoints at 480, 640, 768, 1024 and 1280 px. Phones: one column, full-width buttons, the menu drawer, 2-column cards and footer; at 320 px the header shows the mark only. Checked at 320, 375, 390, 768, 1024,
1280, 1440 and 1920 px: no horizontal scroll.

## Motion

CSS first; `useReveal.ts` is the only script: sections fade and slide in as they scroll into view (`data-reveal` marks what reveals, `.rv` + `--i` the staggered children). The stylesheet hides nothing
by itself; with no `IntersectionObserver`, no JavaScript or `prefers-reduced-motion: reduce`, nothing is hidden and nothing animates.

## Performance

Two chunks: `WelcomePage` (header, hero, footer) and `Sections` (the rest). The font is one 24 KB Latin subset loaded only by this page (`font-display: swap`, same origin: the CSP allows `'self'`). No external
images or scripts, no new dependencies. The entry chunk is unchanged (`frontend/bundle-budget.json` untouched; measure with `cd frontend && npx vite build && node scripts/precompress.mjs && node scripts/check-bundle-budget.mjs`).

## Search engines

`frontend/public/robots.txt` allows `/`, `/welcome`, `/docs`, `/terms`, `/privacy` and disallows the API, the checkout, the console and the signed-in app (no `Sitemap:` line: the public origin is not
known at build time). The server serves it as a static file, revalidated (`no-cache`); `/welcome` gets the app shell like every client-side route (`backend/test/web.test.ts`, `web-docs.test.ts`).
