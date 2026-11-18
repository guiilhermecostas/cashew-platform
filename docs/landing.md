# Landing page (`/welcome`)

What a visitor sees when they open the site bare: a short, honest page about what Cash.ew does (hosted checkout for cards with Apple Pay and Google Pay, MB WAY,
a simple API, signed webhooks, test mode), with an animated ASCII background in the hero.

## Routes

| Address                                 | Who       | What happens                                                                                                                           |
| --------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                     | everybody | `IndexRedirect` (`frontend/src/app/guards.tsx`): signed in → `/home`; signed out → `/welcome`. The entry is **replaced** (Back works). |
| `/welcome`                              | everybody | The landing page. Public, lazy, outside the authenticated app; a signed-in person who opens it simply sees it.                         |
| `/login`, `/signup`, `/forgot-password` | guests    | Unchanged (`GuestOnly`). A protected deep link still goes to `/login?next=…`; sign-out still ends on `/login`.                         |

`/welcome` reads **no session** and makes **no API call** (like `/docs`: `isSessionlessPath` in `lib/session.tsx`), so a guest sees no 401 in the console.
Every link that leaves it is a plain `<a href>` (a full page load): the next page starts the app and reads the session as if it had been opened from the address bar.
Only the bare `/` probes the session, once, to decide where to go.

## Files (`frontend/src/features/landing/`)

| File                                     | Role                                                                                                             |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `WelcomePage.tsx` / `.css`               | The page: header, hero, how it works, what you get, for developers, closing call to action, footer.              |
| `GradientASCII.tsx` / `.css`             | The background component (vendored, see below).                                                                  |
| `gradientAsciiSettings.ts`               | Props, defaults and the clamping of every number.                                                                |
| `gradientAsciiShaders.ts`                | The GLSL programs, as published (do not edit).                                                                   |
| `useDocumentHead.ts`                     | Title, `<meta name="description">` and `<link rel="canonical">` while the page is open; restored when it leaves. |
| `*.test.tsx`, `landing.contrast.test.ts` | Component, page, routing (`app/welcomeRoutes.test.tsx`) and contrast tests.                                      |

Texts: English in the code, Portuguese in `frontend/src/i18n/pt-BR/landing.ts`. Only things the platform really does are claimed (see `docs/payments.md`, `docs/mbway.md`,
`docs/webhooks.md`, `docs/team.md`, `docs/security.md`); no prices (fees are set per merchant), logos, testimonials or numbers. Keep it that way when editing.

## The background: `GradientASCII`

Vendored from **React Bits** (<https://reactbits.dev>, "Gradient ASCII"), ported to TypeScript. Shaders and logic are the published ones. What differs:

- the default font is a system monospace stack (the CSP allows fonts from `'self'` only; nothing is downloaded);
- no WebGL2, `ResizeObserver` or `IntersectionObserver` (old browsers, jsdom): nothing is drawn and nothing throws. The hero has a CSS fallback (dark neutral with a soft orange
  glow) that also shows before the first frame. The component sets `data-gl="ready"` on its container after the first frame (the page then drops the orange glow of the fallback);
- a lost WebGL context (`webglcontextlost`) shows the fallback again, and the component builds itself anew on `webglcontextrestored`;
- `prefers-reduced-motion` is followed live: the background draws one still frame and the pointer and click effects are off. The page itself has no animation either;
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

The page and the component are one lazy chunk (about 9.5 KB brotli + 1.3 KB CSS); the entry only gained the route (+48 bytes). `frontend/bundle-budget.json` is unchanged.

## Search engines

`frontend/public/robots.txt` allows `/`, `/welcome`, `/docs`, `/terms`, `/privacy` and disallows the API, the checkout, the console and the signed-in app (no `Sitemap:` line: the public origin is not
known at build time). The server serves it as a static file, revalidated (`no-cache`); `/welcome` gets the app shell like every client-side route (`backend/test/web.test.ts`, `web-docs.test.ts`).
