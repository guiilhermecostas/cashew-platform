# Performance of the merchant app

The merchant dashboard (`/home`, `/payments`, `/balances`, `/kpi`, `/developers`, `/settings`, `/onboarding`), the sign-in screens and the hosted
checkout must feel light: the first screen appears quickly, and moving between pages never freezes the interface. This page explains how the app
is built for that, how it is measured, the budgets that guard it, and the rules to keep it fast.

The staff console (`/admin`) is a separate lazy chunk that merchants never download (ADR-0014); it follows the same rules but has its own budget
line in `frontend/bundle-budget.json` only for the shared entry.

## How the first screen stays small

| What                                | How                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **One chunk per page**              | Only the dashboard (`/home`), the sign-in screens and the layouts are in the entry. Payments, Balances, Developers (the API documentation), Onboarding, Settings, KPI (and each KPI sub-tab), the hosted checkout, the legal pages and the staff console are each their own chunk (`src/app/lazyRoutes.tsx`, `src/app/router.tsx`).                                            |
| **Phone metadata out of the entry** | `libphonenumber-js/max` is ~190 kB. Bundlers place WHOLE modules in chunks, so the schemas that need it live in modules of their own (`shared/src/phone-schema.ts`, `signup.ts`, `profile.ts`) and `PhoneInput` is not in the UI barrel: the metadata travels only with Sign-up, Settings and the checkout phone field. `@cashew/shared` also declares `"sideEffects": false`. |
| **Vendor chunks**                   | React, the router, React Query and Zod are separate, rarely changing chunks (`vite.config.ts`, `VENDOR_CHUNKS`): after a deploy a returning visitor downloads the application code again, not the libraries.                                                                                                                                                                   |
| **Preloads**                        | Vite adds `modulepreload` links for the entry's static imports; a small Vite plugin also preloads the Latin subset of the Inter font (same origin, `crossorigin`), so text is not blocked on the stylesheet.                                                                                                                                                                   |
| **Compression and caching**         | Every text asset is pre-compressed with Brotli and gzip at build time (`scripts/precompress.mjs`) and served from disk; hashed files under `/assets/` are `immutable` for a year; `index.html` is revalidated with an ETag (`backend/src/plugins/web.ts`).                                                                                                                     |

## How navigation stays light

- **Prefetch before the click.** Hovering, focusing or touching a sidebar link starts downloading that page's chunk (`prefetchRoute`); once the browser
  is idle after the first screen, the small pages (Payments, Balances, Settings, KPI: about 30 kB) are warmed. Only code is prefetched, never data or credentials; it is skipped on data-saver and
  2G connections and is silent when it fails.
- **No spinner flash.** A lazy page shows nothing for 150 ms and only then a spinner (`LazyFallback`), with a reserved height so the layout does not move.
- **Tables never blank.** Lists keep the previous rows while a filter or page is loading (`placeholderData`), polling pauses in background tabs, and
  nothing refetches on window focus.
- **The sidebar animation is coordinated** (`src/lib/shell.ts`): charts wait for the layout to settle instead of redrawing on every frame.
- **Focus management and the skip link are unchanged:** after a route change the content region receives focus (`AppLayout`).

## Budgets

`frontend/bundle-budget.json` holds the limits (Brotli, the size the server sends). `npm run check:budget` (run after `npm run build`) fails when:

- the entry chunk, or all the JavaScript a first visit loads, or the initial CSS grows past its limit, or
- any on-demand chunk grows past the per-chunk limit.

The check lists the largest chunks so it is obvious what grew. If a growth is intended, raise the number in the same change and say why in the pull request.

## Measuring

`frontend/scripts/perf/measure.mjs` drives a real Chrome (Playwright) against a running server. It is **not** part of CI: it needs a server with data.

```bash
# 1. a production build served on one origin, with realistic data
npx vite build --outDir /tmp/perf-dist --emptyOutDir          # from frontend/
APP_ORIGIN=http://localhost:4020 WEB_DIST=/tmp/perf-dist PORT=4020 node --env-file=.env dist/server.js   # from backend/
npm run seed:kpi -w @cashew/backend -- <merchant e-mail> --days 90 --per-day 230   # thousands of payments

# 2. measure (a merchant WITHOUT two-step sign-in; the password never leaves the machine)
PERF_PASSWORD='...' npm run perf:measure -- --base http://localhost:4020 --email <merchant e-mail> --runs 3 --out perf.json
```

For each key route and for two profiles (desktop, and "slow phone": 4x CPU slowdown + 1.6 Mbps / 150 ms) it reports the median of: bytes and requests on a
cold first load, time until the page heading is on screen, Largest Contentful Paint, layout shift, total blocking time and long tasks. It also times
client-side transitions between sidebar pages starting from a warm dashboard. **Compare runs made on the same machine under the same load:** the
numbers that do not depend on load (bytes, requests, chunk sizes) are the reliable ones.

## Rules for contributors

1. **A new page is a new chunk.** Add it to `src/app/lazyRoutes.tsx` (and to `PATH_TO_ROUTE` so it can be prefetched), never import it statically in the router.
2. **Do not import heavy code from the entry or the layout.** Charts, the documentation content, phone metadata, QR code, wallet/KYC catalogues belong to the page that uses them. A static import from `layouts/`, `app/` or `lib/` ends up in everyone's first load.
3. **A schema that imports something large gets its own module** (like `phone-schema.ts`): never put it next to schemas the first screen uses, and keep `"sideEffects": false` in `shared/package.json` true. The same goes for UI that carries heavy data: `PhoneInput` is imported directly, not through the barrel.
4. **Keep lists light.** Paginate or "load more"; never render thousands of rows. Derived data goes through `useMemo`, and heavy rows through `React.memo`, after profiling.
5. **Queries:** a sensible `staleTime`, `placeholderData: keepPreviousData` for filtered or paged lists, `signal` for cancellation, and polling only with `refetchInterval` (it already pauses in background tabs). Security-sensitive data (withdrawals, payout wallets, checkout) deliberately uses `staleTime: 0` / `gcTime: 0`: do not "optimise" that away.
6. **Reserve space** for content that arrives later (skeleton heights equal to the final height) so nothing shifts.
7. **Never trade security for speed:** no inline scripts, no third-party CDNs, no `unsafe-eval`, no sensitive data in long-lived caches. The CSP stays strict.
8. Run `npm run build && npm run check:budget` before opening a pull request that adds a dependency or a page.

## The face page's model

The movement check ([ADR-0037](adr/0037-face-movement-check.md)) loads a face-landmark model (about 18 MB: the WebAssembly runtime and the model) on `/face` only. It is not part of any bundle: the loader is imported from `/face-assets/` at run time,
and it starts while the person reads the notice, so it is usually ready by the time the camera is on. Nothing on the other pages is affected (entry chunk and initial JavaScript are unchanged; `npm run check:budget` stays green).
