# Landing page (`/welcome`)

What a visitor sees when they open the site bare: a short, honest page about what Cash.ew does (hosted checkout for cards with Apple Pay and Google Pay, MB WAY,
a simple API, signed webhooks, test mode), with an animated ASCII background in the hero. It is **one continuous dark page** (hero, sections, footer) in one palette, with one orange accent.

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

1. **Header**: a pane of glass (`GlassSurface`, bending in Chromium, frosted elsewhere) over the hero, `Documentation`, `Sign in`, `Create account`, language select.
2. **Hero** (`h1`): the ASCII horizon, the text on a soft scrim, two buttons. Its bottom melts into the page background.
3. **Showpiece** (`Showpiece.tsx`, `aria-labelledby` an `sr-only` `h2`): rises over the bottom of the hero. Left, a code window with the real `POST /v1/payment-sessions` request and
   its `201` answer (`checkoutUrl`); right, a **mock** of the hosted checkout (Example Shop, €19.99, the method chips, a Pay button) labelled **Illustration**. The mock is HTML and CSS;
   to assistive technology it is one `role="img"` with a description and nothing in it can be focused.
4. **How it works** (`h2`): four steps as a timeline (a line with an orange gradient that draws in, outlined numerals); vertical on phones.
5. **What you get** (`h2`): a bento grid: hosted checkout (large, with the method chips and the `checkoutUrl`), signed webhooks (the `Cash.ew-Signature` header and the event), MB WAY, test mode,
   USDT payouts, team access by role (the real presets), identity verification, audit trail. The border of a card glows along a gradient that follows the mouse (`--mx`, `--my`).
6. **For developers** (`h2`): text and two buttons, and **tabbed code** (cURL / Node.js) with a Copy button (the app's `CopyButton`).
7. **Closing call to action** (`h2`): a frosted glass band (`GlassSurface` with `refraction={false}`) with an animated-gradient primary button.
8. **Footer**: brand, language select, three columns (Product, Legal, Account) in one `nav`, copyright.

Landmarks: `header` (banner), one `main`, `footer` (contentinfo), a skip link, ONE `h1`, then `h2`s (and `h3`s inside them) in order. Focus is the app's orange ring everywhere.

## Files (`frontend/src/features/landing/`)

| File                                          | Role                                                                                                                                                      |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WelcomePage.tsx` / `.css`                    | The page: header, hero, footer, the palette (custom properties on `.landing`) and the shared keyframes. Loads the sections as a second chunk.             |
| `Showpiece.tsx` / `.css`                      | The code window and the mock checkout. The CSS also holds the look of code windows, syntax colours, chips and tags that the sections reuse.               |
| `LandingSections.tsx` / `.css`                | **Second chunk**: how it works, what you get, for developers, the closing band. The reveal hook runs here.                                                |
| `CodeTabs.tsx`                                | The cURL / Node.js tabs (ARIA tabs: arrow keys, Home, End; selection follows focus) and the Copy button.                                                  |
| `snippets.ts`                                 | The code shown on the page, and `tokenize()`, a ~40-line static syntax colourer (regex, spans of text, never HTML). `Highlighted.tsx` renders its tokens. |
| `useReveal.ts`                                | The entrance of sections (see Motion).                                                                                                                    |
| `GlassSurface.tsx` / `.css`, `headerGlass.ts` | The glass pane (vendored) and the values of the header's glass (shared with the contrast test).                                                           |
| `GradientASCII.tsx` / `.css`                  | The hero's background component (vendored, see below).                                                                                                    |
| `gradientAsciiSettings.ts`                    | Props, defaults and the clamping of every number.                                                                                                         |
| `gradientAsciiShaders.ts`                     | The GLSL programs, as published (do not edit).                                                                                                            |
| `useDocumentHead.ts`                          | Title, `<meta name="description">` and `<link rel="canonical">` while the page is open; restored when it leaves.                                          |
| `*.test.ts(x)`, `landing.contrast.test.ts`    | Component, page, tabs, snippets, reveal hook, routing (`app/welcomeRoutes.test.tsx`) and contrast tests.                                                  |

Texts: English in the code, Portuguese in `frontend/src/i18n/pt-BR/landing.ts` (every `t()` needs an entry: `npm run i18n:check`). Only things the platform really does are claimed (see `docs/payments.md`,
`docs/mbway.md`, `docs/webhooks.md`, `docs/team.md`, `docs/security.md`); no prices (fees are set per merchant), logos, testimonials, statistics, certifications or "AI"; never the name of a card processor
(white-label guard); **no decorative icons or illustrations** (text, chips, code, gradients and type only). Keep it that way when editing.

### Changing copy and code

- **Copy**: edit the `t('…')` text and its entry in `i18n/pt-BR/landing.ts`. Brand and product names (Apple Pay, Google Pay, MB WAY, cURL, Node.js) and code are not translated.
- **Code samples** live in `snippets.ts`. `CURL_SNIPPET` and `NODE_SNIPPET` must equal what the documentation renders for `REQ.createEur` (`snippets.test.ts` compares them, so a change in the docs fails
  the test until you copy it here); the request, the answer and the webhook snippet are checked against the same data. The landing does not import the docs content (it would weigh the chunk).
- **Method chips, roles**: `WALLET_CHIPS` in `Showpiece.tsx`; the roles are the presets of Settings › Team.

## Design tokens (custom properties on `.landing`, `WelcomePage.css`)

| Token                                                  | Meaning                                                                                                                                                  |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--lp-bg` `#0e0f11`, `--lp-bg-deep` `#0a0b0d`          | The page; code windows.                                                                                                                                  |
| `--lp-text`, `--lp-text-2`, `--lp-soft`, `--lp-dim`    | White, near-white, calm secondary text, labels.                                                                                                          |
| `--lp-accent` `#f59a23`, `--lp-accent-hi`, `--lp-warm` | The ONE accent, its hover, and the warm yellow of the animation (strings in code, highlights; sparingly).                                                |
| `--lp-code-*`                                          | Code colours that are not the accent or the yellow.                                                                                                      |
| `--lp-card-a`, `--lp-card-hover-a`, `--lp-glow-a`      | White opacity of a card and of a hovered card; the brightest an orange glow may be behind text. **The contrast test builds its backgrounds from these.** |
| `--lp-overlap`                                         | How far the showpiece rises over the hero.                                                                                                               |

`.landing` also sets the app's own tokens (`--surface`, `--text`, `--border`, …) to dark values, so shared components (buttons, the language select, `CopyButton`) look right whatever theme the app is in.
No blue anywhere. Spacing follows an 8 px rhythm, type is fluid (`clamp()`), line lengths are capped (`ch`).

## Motion

CSS first. `useReveal.ts` is the only script: sections fade and slide in as they scroll into view (`data-reveal` marks what reveals, `.rv` + `--i` the staggered children, the timeline line draws in).
It is **progressive enhancement**: the stylesheet hides nothing by itself; only elements still below the fold get `data-reveal-state="pending"` (hidden) and an `IntersectionObserver` turns it into `"in"`
(the entrance animation). Without `IntersectionObserver`, without JavaScript, or with `prefers-reduced-motion: reduce`, nothing is hidden and nothing animates (the stylesheet also switches every
entrance, the card lift and the primary button's sheen off under reduced motion, and `print` shows everything). The hero's background freezes on its own (see below).

## Performance

- **Two chunks**: the first (`WelcomePage`) has the header, the hero, the showpiece and the footer; `LandingSections` (the rest) starts loading the moment the first one runs, and the page reserves
  `min-height: 80vh` for it so nothing jumps.
- **Glass**: the header uses the bending SVG glass (small). The closing band is **frosted only** (`refraction={false}`, `blur(6px)`): an SVG displacement backdrop filter on an element that wide dropped
  scrolling to ~44 fps in Chrome (p95 frame 100 ms); frosted glass scrolls at 60. Everything else is translucent CSS. Do not add more glass.
- No external fonts, images or scripts (CSP is `'self'`); no new dependencies.

## The background: `GradientASCII`

Vendored from **React Bits** (<https://reactbits.dev>, "Gradient ASCII"), ported to TypeScript. Shaders and logic are the published ones. What differs:

- the default font is a system monospace stack (the CSP allows fonts from `'self'` only; nothing is downloaded);
- no WebGL2, `ResizeObserver` or `IntersectionObserver` (old browsers, jsdom): nothing is drawn and nothing throws. The hero has a CSS fallback (dark neutral with a soft orange
  glow) that also shows before the first frame. The component sets `data-gl="ready"` on its container after the first frame (the page then drops the orange glow of the fallback);
- a lost WebGL context (`webglcontextlost`) shows the fallback again, and the component builds itself anew on `webglcontextrestored`;
- `prefers-reduced-motion` is followed live: the background draws one still frame and the pointer and click effects are off, and the page's own entrances stop too (see Motion);
- the pointer and click effects are **passive** `window` listeners (never block scrolling, selecting text or links) and are removed on unmount; it pauses when it is off-screen or the tab is hidden;
- the canvas is `aria-hidden`; the page gives the container `pointer-events: none`.

### Tuning (props in `WelcomePage.tsx`)

`colors` (the ramp, dark to light), `shape` (`horizon` | `pinch` | `rise` | `eclipse`), `characters` (faint to strong), `cellSize`, `density`, `dpr` (pixel-ratio cap; never above 2) and the
rest of the table in `gradientAsciiSettings.ts` (`glyphOpacity`, `gradientOpacity`, `glow`, `depthOfField`, `flicker`, `softness`, `scale`, `flow`, `speed`, `grain`, `variation`,
`mouseInteraction`, `scrambleRadius`, `clickEffect`, `intro`, `lightMode`, `fontFamily`). Today: the orange/yellow horizon, `cellSize` 18, `density` 0.8; **up to 640 px wide**
`cellSize` 24 and `dpr` 1 (phones stay smooth), otherwise `dpr` 1.5. The hero is `min-height: clamp(560px, 100svh, 720px)`.

### Text contrast

The hero text sits over an animation, so it sits on a **scrim** (a soft dark panel behind the text block, and a dark header bar). The colours and opacities are custom properties in
`WelcomePage.css` (`--lp-text`, `--lp-text-2`, `--lp-accent`, `--lp-scrim`, `--lp-bar-scrim`); `landing.contrast.test.ts` reads them and checks WCAG AA (4.5:1) against pure white, the
brightest yellow and the orange of the ramp behind the scrim. Change a colour or an opacity and the test tells you.

## Bundle

Landing, brotli: first chunk about 12.3 KB JS + 3.1 KB CSS, second chunk (`LandingSections`) about 2.4 KB JS + 2.3 KB CSS (before the redesign: 10.9 KB JS + 1.9 KB CSS in one chunk). The entry chunk's source is untouched (its compiled
size moved by about 0.1 KB because it lists the landing chunk's files); `frontend/bundle-budget.json` is unchanged. Measure with `cd frontend && npx vite build && node scripts/precompress.mjs && node scripts/check-bundle-budget.mjs`.

## Search engines

`frontend/public/robots.txt` allows `/`, `/welcome`, `/docs`, `/terms`, `/privacy` and disallows the API, the checkout, the console and the signed-in app (no `Sitemap:` line: the public origin is not
known at build time). The server serves it as a static file, revalidated (`no-cache`); `/welcome` gets the app shell like every client-side route (`backend/test/web.test.ts`, `web-docs.test.ts`).
