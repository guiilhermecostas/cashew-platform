# ADR-0042 — The web app as an installable app (PWA)

**Status:** Accepted (step 1: install; notifications to follow in a separate decision)

**Context.** People use Cash.ew from a phone, and iPhone users in particular want it as an icon on the home screen that opens without the browser's bars.

**Decision.** Step 1 is the installable shell only; it adds no new way to reach the server and no new data on the device.

- `public/manifest.webmanifest` (`display: standalone`, `scope: /`, `start_url: /home`, icons 192 and 512 `any` and 512 `maskable`) and, in `index.html`, the `apple-touch-icon` (180 px) and the `apple-mobile-web-app-*` lines Safari on iPhone and iPad reads. The icon is the supplied `pwalogoapp.png`, kept as source in `src/assets/brand/` (never served; 1080 px) and resized to `public/pwa-icon-{180,192,512}.png` (sips lines in the brand README).
- **No service worker and no offline cache yet.** A worker that caches pages of a payments console risks showing one person's data to the next, and nothing needs it to install. One arrives with notifications (a decision of its own: VAPID keys, a subscriptions table, consent, an opt-in per person), and will cache nothing that is authenticated.
- The server serves the manifest like any un-hashed file (`no-cache`, `nosniff`, `application/manifest+json`); the page CSP needs no change (`manifest-src` falls back to `default-src 'self'`).
- The installed app is the same site: the staff console and Meet open inside the same scope, the sessions and cookies are the browser's, and signing out signs out of both.

**Consequences.** Tests: `frontend/src/pwa.test.ts` (manifest, icons, `index.html`), `brand.test.ts` (icon sizes; the 1080 px master stays out of `public/`), `backend/test/web.test.ts` (how the manifest is served).
