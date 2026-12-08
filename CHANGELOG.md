# Changelog

All notable changes are documented here ([Keep a Changelog](https://keepachangelog.com), [SemVer](https://semver.org)).

## [Unreleased]

### Meet: videos, pictures and zip files in the chat; any picture on the whole screen

- The chat accepts mp4, mov, m4v, 3gp, webm, mkv, avi, mpg/mpeg, more pictures (bmp, tiff, heic, heif, avif) and zip, 7z and rar archives, still checked by the name and by the first bytes, still encrypted, download-only and deleted when the meeting ends. Up to 50 MB a file and 250 MB a meeting. Node's request deadline is 120 s (was 30 s) so a video can be sent. [ADR-0047](docs/adr/0047-meet-more-files-and-full-screen.md).
- Every picture in a call (a camera or a shared screen) has a full-screen button (also a double click; Escape leaves). Where the browser has no full screen (iPhone) the page expands the picture. While somebody shares their screen it takes the room and the others become a strip.

### Fix: a success and a failure at the same moment could end in a 500

- Found by a test that failed now and then in CI and locally: when a sign-in succeeded (clearing the failure counter) at the very instant another attempt of the same person failed, the counter row could vanish between "create it if missing" and "read it for update", and the second request answered `500` instead of `401`. The row is now created-or-locked in ONE statement (`ON CONFLICT DO UPDATE … RETURNING`) in `LoginGuard.fail`, `claim` and `throttle`. A race test (150 rounds on two connections) fails without the fix and passes with it.

### Face validation: an oval over the camera, and the e-mail says "Fazer validação facial"

- The capture page shows an **oval over the camera** (like a bank's identity check) instead of written steps under the picture: dashed while the face is not found, amber while it must move, green when it fits (the start button waits for green); during the check a ring fills as each movement is made, five dots count them, arrows pulse on the side to turn to, and one short line sits on the picture (also read out to screen readers). The picture is always 3:4 and the check now judges what is inside the oval (`check/geometry.ts`: a wide laptop camera and a tall phone camera behave the same). The button reads "Start face validation" / "Fazer validação facial".
- The **e-mail** (first request and re-verification) now says "faça a validação facial" with a **"Fazer validação facial"** button and lists the five movements; no more "gravar um vídeo". ADR-0037 addendum, `docs/face-verification.md`.
- Tests: oval and geometry (14 new), page (45, Portuguese included), e-mail wording (1 new). **Not tried on real faces: tune the oval and the `FIT`/`FRAMING` margins on the phones your customers use.**

### Meet: video meetings inside the staff console (ADR-0038)

- **Relay for strict networks:** support for **Cloudflare's TURN service** (`MEET_CLOUDFLARE_TURN_KEY_ID`, `MEET_CLOUDFLARE_TURN_API_TOKEN`): the server asks Cloudflare for short-lived credentials at every join; if it cannot, the call uses STUN only. Verified against the real service (relay candidates over UDP, TCP and TLS). Tests: 12 new.
- New **Meet** section for every member of the console: start a meeting (optionally shown to the whole team) or join with a code or link; lobby with a preview, microphone, camera and **screen sharing**, up to **6 people**, the call keeps going while you use other sections (a small bar leads back), leave or (whoever started it) end it for everybody. Links keep the code after `#`, so it is in no log; opening one while signed out signs you in and comes back to it.
- Audio and video go **straight between the browsers** (WebRTC, encrypted); the server only introduces people (in memory, over server-sent events + POSTs, no new dependency). The staff session is re-checked every 20 s for the whole call; a revoked, idle or disabled member is removed.
- `Permissions-Policy` now allows camera, microphone and screen capture on `/admin/*` (still denied everywhere else; `display-capture` is now explicitly denied elsewhere). New settings `MEET_STUN_URLS`, `MEET_TURN_URLS`, `MEET_TURN_SECRET` (optional relay for strict networks). Audit `admin.meet.created|joined|ended`.
- Tests: ~140 new (hub, HTTP, stream, limits, settings, controller, signalling, connections, devices, page) and a three-window real-browser check on the production build.

### Face recording: five movements, judged while it is made (ADR-0037)

- The capture page now **checks the movements on the device**: one side, the **other** side, up, down, smile, after a neutral pose. A face-landmark model (MediaPipe, WebAssembly) reads the camera; the recording is sent **only when all five were seen**. A movement not seen in 10 s, or a face that cannot be read, discards the recording (nothing is sent) and the person tries again with the camera on. The page guides the framing ("move closer", "center your face"), ticks the movements off and names the one that was missed.
- The server refuses a recording without the measured evidence (`FaceMeta` v2: five steps, each `gain` above its minimum, plausible timings); old recordings stay readable (`FaceMetaStoredSchema`) and staff still see their three buttons. `FaceSession` carries `purpose` and `stepTimeoutSeconds`; a completed re-verification says "withdrawals work as usual again" instead of "your application".
- Model and runtime are served from our origin under `/face-assets/` (runtime copied from the pinned `@mediapipe/tasks-vision` at build; the 3.7 MB model committed with its SHA-256). The CSP of `/face` alone adds `'wasm-unsafe-eval'`. The model is fetched while the notice is read; the entry chunk is unchanged (41.6 KB).
- Fixes found on the way: a second re-verification request after a completed one was refused with "already recorded" (ADR-0036).
- Tests: movement check (44), metadata (4), pinned model (3), page with a scripted model (43 + Portuguese), evidence refused by the server, CSP of `/face` (3). **Thresholds were not tried on real faces: test on the phones your customers use** (`docs/face-verification.md`).

### Face verification of an approved account (ADR-0036)

- Staff can ask an **approved** (Brazilian) merchant for a new face recording: **Face verification** card on the merchant page (`kyc:review` + authenticator code). From the request until the person records the video, **money cannot leave the account** (withdrawals, Pix withdrawals, PIX OUT, payout-account changes; the staff desk does not start or pay a withdrawal): `403 face_verification_pending`. Receiving payments and signing in are unaffected. Staff can send a new e-mail or cancel the request.
- Migration `0022_face_recheck`: `accounts.face_hold_at/by`, `face_verifications.purpose`, one recorded row per account and purpose, trigger rules (a re-verification row needs an approved account with the hold; a hold needs an approved Brazilian account; **no withdrawal row can be inserted for an account on hold**). `database/schema.sql` regenerated.
- The hold goes on in the same transaction as the link, and ends in the same transaction as the recording. The merchant sees a notice on every page (lazy chunk), disabled withdrawal buttons and `account.faceCheckPending` on the session; PIX OUT says `face_check`.
- Tests: `backend/test/face-recheck.test.ts` (16), `frontend` notice (4), staff card (11), withdraw dialog (1). `docs/adr/0036-…`, `docs/face-verification.md`, `docs/admin.md`, `docs/api.md`, `docs/security.md`.

### Password reset from the staff console

- **Send password reset** on a merchant's page (People): e-mails the person the usual single-use link (30 minutes) to the address on file. New permission `merchants:reset_password` (administrators) + a fresh authenticator code; 3 an hour per person; the link is never shown to staff and nothing changes until the person uses it. Audit `admin.user.password_reset_sent|failed` (staff id and person id, no address, no token). `docs/adr/0035-staff-password-reset.md`, `docs/admin.md`, `docs/api.md`.
- Tests: `backend/test/admin-password-reset.test.ts` (11), `frontend/src/features/admin/passwordReset.test.tsx` (7); the permission matrix lists the new route.

### Landing page at `/welcome`

- **`/` now shows a landing page to people who are not signed in** (signed-in people still go to the dashboard). The entry is replaced, so Back never returns to a redirect. `/login`, `/signup` and `/forgot-password` are unchanged, a protected link still goes to `/login?next=…`, and sign-out still ends on `/login`.
- **`/welcome`**: public, lazy, no session probe and no API call (like `/docs`). Dark hero with the animated ASCII horizon (React Bits **Gradient ASCII**, vendored and ported to TypeScript: system font, no throw without WebGL2, CSS fallback, context-loss handling, reduced motion, passive listeners removed on unmount, lighter settings on phones), then how it works, what you get, for developers and a closing call to action. Only features the platform has; no prices, logos or numbers. English and Portuguese; title, description and canonical set by the page.
- Text over the animation is checked against the worst background (`landing.contrast.test.ts`, WCAG AA). `frontend/public/robots.txt` allows the public pages and disallows the API, the checkout, the console and the signed-in app.
- Tests: component, page (zero fetches), routing, contrast, white-label guard, robots/`/welcome` on the server; the production smoke test visits `/` and `/welcome`. See `docs/landing.md`. No backend code changed; entry chunk +48 bytes brotli.

- **Landing page redesign (below the hero)**: one continuous dark page with one orange accent. A **showpiece** under the hero (the real `POST /v1/payment-sessions` request and its `201` answer in a code window, next to an HTML/CSS mock of the hosted checkout labelled "Illustration"); **How it works** as a timeline whose line draws in; **What you get** as a bento grid (hosted checkout, signed webhooks with the `Cash.ew-Signature` header, MB WAY, test mode, USDT payouts, team roles, identity verification, audit trail) with a border glow that follows the mouse; **For developers** with accessible cURL / Node.js tabs and a Copy button; a frosted-glass closing call to action; a footer in columns (Product, Legal, Account). Text and code only (no icons or illustrations); fluid type; works from 320 px; Portuguese translated.
- **Motion** is CSS-first and progressive: a small `IntersectionObserver` hook reveals sections that are below the fold; without the API, without JavaScript or with reduced motion everything is simply visible. The sections under the showpiece are a second lazy chunk (the hero loads first). The closing band uses frosted (not bending) glass because an SVG backdrop filter on a band that wide cost scrolling frames.
- Tests: page structure and headings, tabs (roles, arrow keys, Home/End, Copy), the showpiece, snippets equal to the documentation's own output, the reveal hook (with, without `IntersectionObserver`, reduced motion), and contrast for every text/background pair of the new sections (including text over the glows). `docs/landing.md` describes the structure, tokens and how to change copy and snippets. The white-label test now waits for the second chunk.

### Example checkouts (card, Apple Pay and Google Pay, MB WAY) and public documentation

- **Three example projects** in Developers > Example project, chosen with a switcher (`?tab=example&checkout=card|wallets|mbway`): **Card**, **Card, Apple Pay and Google Pay** (the same API call: no extra code is needed, and the README says so, with what each device shows and a short wallet checklist) and **MB WAY** (the page collects name, Portuguese mobile and NIF, validated in the page and again by the server; `paymentMethod: "mbway"` + `customer`, EUR only; the 23% VAT on top is explained; `PAYMENT_METHODS=card,mbway` lets the customer choose on the hosted page). Zips: `cashew-example-shop-card.zip`, `-wallets.zip`, `-mbway.zip` (the old `cashew-example-shop.zip` is now the card one). The sample code stays zero-dependency Node.js; the three projects are composed from one base (`example/compose.ts`).
- **"Try this checkout in test mode"**: a button per checkout creates a TEST payment session in your own account (dashboard endpoint, session + CSRF, never a key) with the request shown beside it and opens the hosted checkout in a new tab. Disabled on Live (with the hint to switch to Test), without the Create payments permission and for a blocked account; clear messages for rate limits, 503 and network errors.
- **Public documentation at `/docs`**: the Documentation and Example project tabs without signing in, shareable (`?doc=<topic>#<section>`, `?tab=example&checkout=…`), in English and Portuguese, test-mode snippets, "Sign in to try it in test mode" instead of any action that needs an account. It makes no API call (no session probe). The Documentation tab of the dashboard shows a **Public link** row with Copy; the sign-in screens link to it.
- **Under the hood**: `DocsPlacement` context, `useMode()` returns test mode without a provider, `checkoutHref` moved to `lib/url.ts`, `llms.txt` / `llms-full.txt` regenerated, backend test `web-docs.test.ts` for the `/docs` route. No backend code changed.

### Apple Pay and Google Pay on the hosted checkout

- The card form of the hosted checkout now offers **Apple Pay and Google Pay** where the customer's browser and wallet support them (card payments made with a wallet: same PaymentIntent, same fees, same webhook). Before, they were switched off.
- `Permissions-Policy: payment=(self "https://js.stripe.com")` on `/pay/…` only (everything else keeps `payment=()`); the public Apple Pay domain file is served at `/.well-known/apple-developer-merchantid-domain-association` (any other `/.well-known/…` is a 404).
- **One-time set-up by the platform owner** (see `docs/payments.md`): enable Apple Pay and Google Pay and register `cashew.payfac.dev` as a payment method domain in the card processor's dashboard, in test and live mode.

### Staff console: Brazilian accounts with pending items

- **Merchants list**: a **Pending** column and filter show which Brazilian accounts still owe the face verification (**Face: waiting / link opened / link expired / e-mail not sent**) and/or the authenticator (**2FA**), to chase them. The same badges appear in the merchant's page header. Portuguese translated.
- **API**: `GET /api/admin/merchants?pending=face|mfa|any` (a SQL condition: works with `q`, `kycStatus`, `blocked` and the cursor) and `pending: { face, mfa }` in every merchant of the list and of the detail (statuses only). Same permission as the list (`merchants:read`); a list view is not audited.
- **Rules**: face is pending only while the application is under review and the latest verification of that submission is not recorded (accounts approved before the feature, other countries and `FACE_VERIFICATION=off` are never face-pending); 2FA is pending for any Brazilian account whose owner has no authenticator.
- **No migration**: the lookup uses the existing index `idx_face_account`.

### Face verification for Brazilian accounts ([ADR-0031](docs/adr/0031-face-verification.md), [`docs/face-verification.md`](docs/face-verification.md))

- **After a Brazilian KYC application is submitted, the person gets an e-mail (Portuguese) with a link that works for 5 minutes.** It opens a page that records a short guided video (look to one side, to the other, smile). Staff watch it next to the documents (with buttons that jump to each movement) and **cannot approve before it exists** (`409 face_required`); they can always reject. A new submission after a rejection starts a new verification.
- **A recording reviewed by people, not an automatic check.** No matching, no liveness claim.
- **Switch:** `FACE_VERIFICATION=on|off` (default `on`, `off` under `NODE_ENV=test`); with `off`, Brazilian KYC works as before. The link is sent by the platform's mailer, so it needs the mail provider configured and verified.
- **Security:** token in the URL fragment (never in a log), stored only as a SHA-256, 5-minute life checked on every call, one recording per link, one uniform answer for every invalid link, magic-byte and size checks before the body is read, consent required, resend cooldown (60 s) and 5 per hour; the video is envelope-encrypted like the identity documents, streamed to staff with `Range`, audited, erased with the account and re-wrapped by `crypto:reencrypt`. `Permissions-Policy` allows the camera only on `/face`; the microphone never.
- **Database:** migration **`0019_face_verification`** (new table `face_verifications`, RLS, guard trigger, no DELETE). Apply it before the deploy.
- **API:** `POST /api/face/open`, `POST /api/face/video` (public, token header); `POST /api/kyc/face/resend`; `GET /api/admin/verifications/:id/face/video`, `POST /api/admin/verifications/:id/face/resend`; `face` in the KYC state and in the verification detail. New error codes `face_link_invalid`, `face_required`, `face_already_recorded`, `face_unavailable`, `face_mail_failed`.
- **Applications already waiting for review** (Brazil) have no verification: staff send the e-mail from the console before they can approve.

### Staff console in Portuguese

- **The staff console has the same language switch as the merchant dashboard** (chip beside the person in the account menu): English and Português (Brasil), remembered in the browser. Every screen, dialog, label and the staff API's error messages are translated; ids, API terms, typed confirmation words (`LOCK`) and data stay as they are.
- **Own chunk**: the console's catalogue (`i18n/pt-BR/admin/*.ts`) loads only on `/admin`, so merchants download nothing extra. `npm run i18n:check` now covers `features/admin`; `i18n:check-server` covers the staff API.

### Terms of Service: describe what you sell (version 2026-11-16.2)

- **New clause** (section "Card payments"): the original product or service must be stated in the API `description` field. If it is missing, or does not match what is really sold, Cash.ew may retain the affected amounts and refund the customers; repeated or deliberate mismatches can lead to suspension. A matching item was added to the prohibited uses.
- **Versions** may carry a same-day revision suffix (`2026-11-16.2`); the legal pages show the date part. The new version is recorded at sign-up and invitation, as before.
- **API docs and dashboard hints** now say "name the product you really sell" (still optional for the API: it is a contractual duty, not a validation); Portuguese translated.
- **Tell existing merchants** about the updated Terms (notifications or a campaign).

### Rolling reserve: retention per sale ([ADR-0030](docs/adr/0030-rolling-reserve.md), [`docs/reserves.md`](docs/reserves.md))

- **A percentage of each live sale's ticket is held back** after the standard fees (US$ 100 at 10 % retains US$ 10), per merchant, **0 % by default for everybody**, set in the staff console with hold days up to 90 (applies to future sales).
- **Staff** see every reserve (which sale, when, which merchant, how much is still held) with filters and totals, **release held funds by hand with a fresh authenticator code** (one reserve in whole or in part, or everything for a merchant), and can **lock a merchant's reserve permanently** when fraud is found.
- **Merchants** see only the **total retained per currency** (Balances); retained money is never available or withdrawable.
- **Released** on schedule (never later than 90 days), when a sale is refunded in full, and **used to cover lost chargebacks**; never while the sale has an open chargeback, never for a locked reserve (enforced by the database).
- **Terms of Service updated** (version 2026-11-16): retention, the 90-day maximum, coverage of chargebacks, the permanent block, refunding affected customers and notifying the competent authorities.
- **New**: migration `0018_reserves` (account terms and lock, tables `reserves` and `reserve_events`, ledger types `reserve` / `reserve_release`, guards), `GET /api/reserves/summary`, staff `GET /api/admin/reserves[/:id]`, `GET|PUT /api/admin/merchants/:id/reserve`, `POST /api/admin/reserves/release`, `POST /api/admin/merchants/:id/reserve/lock`; permissions `reserves:read` / `reserves:manage`.
- **Production**: apply migration `0018` before deploying (nothing changes until a percentage is set); tell existing merchants about the updated Terms.

### Languages: English and Brazilian Portuguese ([ADR-0028](docs/adr/0028-languages.md), [`frontend/src/i18n/README.md`](frontend/src/i18n/README.md))

- **A language chip beside the person in the account menu** ("EN"; it opens English / Português (Brasil)), and a compact picker on the pages without that menu (sign-in, sign-up, invitations, the hosted checkout, legal pages). The choice is saved in the browser and used from the first paint; the first visit follows the browser's language (any Portuguese → pt-BR).
- **Every screen of the dashboard, sign-in, onboarding, checkout, Settings, Team, Developers (keys, webhooks, logs) and the Documentation** is translated. The documentation translates **prose only**: endpoints, JSON fields, headers, event names, error codes, enum values and code never change (a test compares every code span of the Portuguese with the English). Server error messages are translated where the API error is created (283 entries, with patterns for messages that carry values).
- **Dates, numbers and money follow the language** (`US$ 1.234,56`, `16 de nov. de 2026`, `há 2 horas`, country names); English keeps its formats.
- **Not heavier**: English loads nothing extra; Portuguese is one on-demand chunk (≈50 kB compressed, fetched on the first switch or visit, warmed when the menu is hovered) plus one for the documentation; the runtime is ≈1.4 kB; switching loads first and then re-creates the screen in one render (no mix of languages). The entry chunk stays within its budget.
- **Guards in CI**: `npm run i18n:check` (every text of the code has its translation; `{placeholders}`, `<tags>` and plural forms match; no text built at run time) and `npm run i18n:check-server` (every message the API or `shared` can produce has its translation).
- **Not translated**: the legal documents' body (needs legal review; a notice says so), the e-mails the server sends (next step: they need the person's language stored), `llms.txt`.

### Chargebacks: a tab for merchants, a desk for staff ([ADR-0029](docs/adr/0029-chargebacks.md), [`docs/chargebacks.md`](docs/chargebacks.md))

- **Chargebacks tab** in the dashboard: only the disputed payments, with filters (search by customer e-mail or id, status, reason, currency, dates, amount), a summary strip and a banner while something needs an answer. Test mode can simulate one.
- **Every chargeback must be answered**: contest it with an explanation, or accept it, before its deadline (7 days); late answers are taken and marked; the answer can be improved until it is decided; notifications and e-mails go to the owner and to the people who may answer.
- **The money follows**: opening a chargeback debits the balance by the disputed amount at once, winning it credits it back (two new ledger types, enforced by the database); a payment with a chargeback cannot be refunded meanwhile.
- **Staff desk** (`/admin` › Chargebacks): every merchant's chargebacks with filters, the merchant's answer, the full history with internal notes, fraud signals (the merchant's chargeback rate, the same customer across the platform), registering a chargeback, recording the provider's decision (step-up), notes.
- **Sources**: the card provider's `charge.dispute.created` / `closed` webhooks (subscribe the endpoint to them), staff registration, and the test-mode simulation.
- **Team and staff permissions**: `chargebacks:read` / `chargebacks:respond` (merchant) and `chargebacks:read` / `chargebacks:manage` (staff).
- **New**: migration `0017_chargebacks` (tables `chargebacks` and `chargeback_events`, ledger types, guards), `GET /api/chargebacks`, `…/summary`, `…/:id`, `POST …/:id/respond`, `POST /api/payments/:id/simulate-chargeback`, staff `GET|POST /api/admin/chargebacks…`.
- **Production**: apply migration `0017` before deploying; subscribe the provider webhook to the two dispute events.

### Webhooks: logs with the server's answer, retry policy, sample events ([ADR-0027](docs/adr/0027-webhook-logs-and-retry-policy.md), [`docs/webhooks.md`](docs/webhooks.md))

- **Logs with an eye.** Every delivery attempt is logged with what the merchant's server answered (status, content type, a redirect's `Location`, the first 2 000 characters of a text body), shown as plain text; the log has status and event-type filters. The signature and the secret never appear.
- **Retry policy per endpoint.** 1 to 8 attempts and either the progressive schedule or ONE fixed wait of 30 s to 24 h (e.g. "retry after 30 seconds, up to 3 attempts"). Defaults are what every endpoint did before; a change applies to what is waiting.
- **Test events with a choice.** The connection test, and samples of `payment.succeeded`, `payment.failed`, `payment.refunded`, `payout.paid`, `payout.failed` (test-mode endpoints only), flagged `"simulated": true`, single attempt, never counted as failures, nothing booked.
- **New**: migration `0016_webhook_logs` (`webhooks.retry_max_attempts`, `retry_delay_seconds`, append-only table `webhook_attempts`), `GET /api/developers/webhooks/:id/deliveries/:deliveryId`, `type` on `POST …/test`, `retry` on create and `PATCH`, `status` / `type` filters on the deliveries list.
- **Production**: apply migration `0016` before deploying.

### Team access: share an account by role ([ADR-0026](docs/adr/0026-merchant-team-access.md), [`docs/team.md`](docs/team.md))

- **Settings › Team**: the owner invites people by e-mail and chooses what each may do — presets (Analyst, Support, Developer, Finance, Full access) or permission by permission (payments, refunds, balances, withdrawals, wallets, reports, API keys, webhooks, verification, team). Full access needs the typed word `FULL ACCESS`; everything needs a fresh authenticator code.
- **Each person is themselves**: own e-mail, password and mandatory authenticator; every action is audited under their name; the owner can change or remove anyone (within their own access) and it takes effect on the next request.
- **One fail-closed route table** (`plugins/team-access.ts`): a dashboard route nobody decided is owner-only, and a test walks every registered route. Menu items, pages and buttons follow the person's access.
- **Safe by design**: no way to grant more than you hold, to touch the owner (the database refuses it too), or to probe which addresses have accounts; removal ends sessions at once; account-wide e-mail and the withdrawal security pause follow the people who can move money.
- **New**: migration `0015_team` (`users.team_role`, `team_permissions`, `disabled_at`, `invited_by`; table `team_invites`; guard trigger), `GET /api/team`, `POST /api/team/invites[/:id/resend]`, `DELETE /api/team/invites/:id`, `PATCH /api/team/members/:id`, `POST /api/team/members/:id/remove`, public `POST /api/auth/team-invite/start|accept`; the session now carries `access`.
- **Production**: apply migration `0015` before deploying (every existing user becomes an owner).

### Faster, lighter navigation ([`docs/performance.md`](docs/performance.md))

- **Smaller first load.** The phone-number metadata (~190 kB) and the API documentation (~180 kB) are no longer part of the first screen: Payments, Balances, Developers and Onboarding are on-demand pages like Settings and KPI, and the phone-dependent schemas live in their own modules (`phone-schema.ts`, `signup.ts`, `profile.ts`) with `PhoneInput` out of the UI barrel, so the metadata only loads where it is used. React, the router, React Query and Zod are separate long-lived vendor chunks, so a deploy no longer re-downloads them.
- **Navigation without waiting.** A page's code starts downloading when its sidebar link is hovered, focused or touched, and the small pages (Payments, Balances, Settings, KPI) are warmed when the browser is idle; a lazy page shows no spinner for the first 150 ms. The Latin Inter font is preloaded.
- **Guardrails.** `npm run check:budget` fails a build whose entry, initial JavaScript, initial CSS or any on-demand chunk outgrows `frontend/bundle-budget.json`; `npm run perf:measure` (`frontend/scripts/perf/measure.mjs`) measures cold loads, Largest Contentful Paint, layout shift, long tasks and client-side transitions in a real Chrome under desktop and slow-phone profiles.
- Security is unchanged: the CSP stays strict, nothing is inlined or loaded from a CDN, and sensitive queries (withdrawals, wallets, checkout) keep `staleTime: 0`.

### Staff invitations and permissions ([ADR-0023](docs/adr/0023-staff-invitations-and-permissions.md), [`docs/admin.md`](docs/admin.md))

- **Invite a team member from the console.** Team › Invite a member: the e-mail and exactly which permissions the person gets (presets Support, Reviewer, Finance, Marketing, Full access, or tick each one; permissions that need another bring it along). Selecting every permission is full access and asks for the word `FULL ACCESS`.
  A fresh authenticator code in the request confirms it. The person gets a single-use link (72 h) and sets their own name, password and authenticator; nothing secret is ever e-mailed or shown to anyone else.
- **Team page**: Members (access at a glance, Edit access, Disable / Enable) and Invitations (status, invited by, Resend, Revoke). Nobody can invite, edit or disable access beyond their own; not oneself; the last full-access member is protected.
- **Permissions are data** (migration `0014_staff_invites`: `staff_users.permissions`, role `custom`, table `staff_invites`; existing members keep exactly the access their role gave). The menu, start page and buttons follow the access.
- **New endpoints**: `GET|POST /api/admin/staff/invites`, `POST …/invites/:id/resend`, `DELETE …/invites/:id`, `PATCH /api/admin/staff/:id/permissions`, and the public `POST /api/admin/invites/start|accept`. New audit events `admin.staff.invited|invite_resent|invite_revoked|invite_accepted|permissions_changed`.
- `npm run admin:create` accepts `--permissions a,b,c` instead of `--role`.
- **Production**: apply migration `0014`; the mail transport must work (an invitation whose e-mail failed is shown as such and can be resent).

### HTTP surface hardening ([ADR-0025](docs/adr/0025-http-surface-hardening.md), [`docs/security.md`](docs/security.md) §16)

- **Rate limits count one client per network.** An IPv6 /64 is one client (it used to be 2^64): the global limiter, every route limiter, the `/v1` failed-key limiter and the upload budget.
- **Password guesses are claimed before they are compared.** Sign-in, re-confirmation, password change and the staff console reserve an attempt under a row lock before Argon2 runs; a burst of parallel guesses compares at most five.
- **The staff console cannot be locked out by a stranger.** Counters per (address, client network) plus a shared ceiling that exempts the member's known networks; `admin:create` / `admin:reset` clear every counter (migration `0012_http_hardening`: `login_attempts.subject`).
- **Per-account and per-staff ceilings.** On top of the per-network limits, one merchant account (and one staff member) gets one allowance — 600 reads and 120 writes a minute, tunable with `ACCOUNT_READS_PER_MIN` / `ACCOUNT_WRITES_PER_MIN` — so a stolen session spread over many networks cannot multiply it.
- **Argon2 concurrency gate** (2 at a time, bounded queue, 503 `service_busy` + `Retry-After`), a 12-thread libuv pool, and webhook hostnames resolved with c-ares (bounded overall and per account) instead of `dns.lookup`. Two more blocked IPv6 ranges.
- **Body guard**: NUL bytes, deep nesting, more than 5 000 values and arrays beyond 2 000 elements are a 400 before any schema runs; control characters refused in API key names and payment descriptions; session ids shape-checked.
- **No enumeration oracle in forgot-password**, no attacker-chosen text in the sign-up code mail, other devices signed out when two-factor is turned off or the recovery codes are regenerated.
- **Deadlines and budgets**: request 30 s / headers 15 s / idle 60 s, `/readyz` cached 5 s and rate limited, document uploads limited per network and overall and refused before the disk is nearly full (503 `storage_unavailable`).
- **Reset and verification links carry the token in the URL fragment** (never sent to a server); the old `?token=` form still works for one release.
- **CSP reporting** at `POST /csp-report`, `GET /.well-known/security.txt`, `HSTS_PRELOAD`, `SECURITY_CONTACT`; `SECURITY.md` no longer names the undeliverable `security@cash.ew`.
- **Boot fails closed** on a hosting platform without `NODE_ENV`; `STRICT_ADMIN_NETWORK=true` makes `ADMIN_ALLOWED_IPS` mandatory (a loud warning otherwise; `ADMIN_ALLOW_ANY_IP=true` opts out).
- **Pipeline**: `@fastify/static` 10.x, the CI audit gate (`scripts/audit-gate.mjs`, level `high` never lowered, dated exceptions only in `.audit-allowlist.json`), `--ignore-scripts` on Render and in the image, the base image pinned by digest (Node 22.23.5), no `npm`/`yarn` in the runtime image, `pino-pretty` a dev dependency, `render.yaml` waits for the CI (`checksPass`) and builds no previews, `ci-ok` aggregate check, Dependabot cooldown + Docker, `.npmrc`, a stronger `check:secrets`, and `node backend/dist/admin-create.js` / `admin-reset.js` for servers without `tsx`.

### KPI sub-tabs, reports by topic, comparisons and filters ([`docs/kpi.md`](docs/kpi.md))

- **The KPI page is organised into sub-tabs** that are routes: `/kpi/overview` (the previous page, unchanged in substance), `/kpi/sales`, `/kpi/payments`, `/kpi/refunds`, `/kpi/customers`, `/kpi/payouts`, `/kpi/fees` and `/kpi/compare`.
  `/kpi` redirects to the Overview keeping its query string. Each tab is loaded on demand; the tabs are real links with WAI-ARIA keyboard behaviour (arrows, Home, End), and the focus stays on the tab.
- **One filter bar** (all tabs but the Overview), kept in the URL: period (7 d / 30 d / 90 d / 12 m / this month / last month / custom, up to 400 days), comparison (previous period, same period last year, custom, none),
  grouping (auto / day / week / month), currency, payment method, card network, status and an amount range, with removable chips and "Reset filters". Anything invalid in the address falls back to its default.
- **New endpoints** `GET /api/kpi/{sales,payments,refunds,customers,payouts,fees,compare}`: aggregation in PostgreSQL in the viewer's time zone (daylight-saving correct), the period and its comparison with the same filters,
  server-side CSV export (formula-injection safe, 5,000 rows at most), strict bounded queries, one read-only transaction with an 8 s statement timeout, per-account rate limit, `no-store`. Counts only: no customer data.
  The Compare builder takes a metric and a dimension from allow-lists. The refund statements now look the refunded payment up by its primary key (the old plan took 21 s on 100,000 payments), also in the Overview.
- **Tests:** hand-computed fixtures per topic, DST and bucket boundaries, filter matrix, comparison maths, validation, tenant isolation, CSV, limiter, write-nothing check, URL state, states, privacy and white-label for every tab;
  `KPI_PERF=1` measures every report on 100,000 payments.

### MB WAY (Portugal, EUR) ([ADR-0022](docs/adr/0022-mbway.md), [`docs/mbway.md`](docs/mbway.md))

- **New payment method.** `paymentMethod: "mbway"` (or `paymentMethods: ["card","mbway"]`) on `POST /v1/payment-sessions` and in the dashboard's Create payment dialog; the hosted page asks for the Portuguese mobile number and NIF and
  waits while the customer approves in the MB WAY app. VAT of 23% is added on top: the customer pays `amount + VAT`, the merchant is credited `amount`, the fee is calculated on `amount`; payments carry `vatAmount` and `customerTotal`.
- **Test environment in our API.** A built-in simulator (no network, no real phone): `910000001` approves, `…02` declines, `…03` expires, `…04` is unavailable, `…05` is rejected by the bank. Live never falls back to it.
- **Safe by construction.** The partner's webhook (`POST /webhooks/eaglepay`) is only a trigger; every result is booked from an authenticated lookup. A sweeper re-checks charges. NIF and name are never stored; the phone is masked + hashed
  for per-phone / per-link limits. MB WAY payments are not refundable through the API.
- **`/admin` › Acquirer › EaglePay · MB WAY.** Live credentials entered in the console with the same protections as the Stripe keys (fresh authenticator code, `LIVE`, verified before saving, encrypted, audited, e-mailed).
- **Docs:** new MB WAY topic in Developers › Documentation (plain steps, copy-and-paste examples, the test numbers), also in `llms.txt`.
- **Migration `0010_mbway`**: apply it before deploying (`npm run migrate`), then enter the credentials in the panel and register `https://<domain>/webhooks/eaglepay` in the partner's dashboard.

### In-app notifications and e-mail campaigns ([ADR-0020](docs/adr/0020-in-app-notifications.md), [ADR-0021](docs/adr/0021-email-campaigns.md), [`docs/notifications.md`](docs/notifications.md), [`docs/marketing.md`](docs/marketing.md))

- **The bell is real.** Merchants see an unread badge and the latest notifications (plain text, in-app links, mark read / all read, refreshed every minute). The platform raises notices for verification and wallet
  decisions, live withdrawal results and blocks, in the same transaction as the change. The icon in the empty state is gone.
- **`/admin` › Notifications (admin only).** Compose with a preview and a live recipient count, audience by status / country / account ids, send with a confirmation that names the count, take down, history with the read rate.
- **`/admin` › Marketing › Campaigns (admin only).** E-mail campaigns of two types: **marketing** (opt-in only) and **service** (every verified user, own typed word). Safe markup (no HTML), a preview built from the same
  tree, test to yourself, schedule, pause / resume / cancel, progress, **Sending limits** (per second / per day, footer address). Starting needs the step-up, a fresh authenticator code, the typed word and the exact count.
- **Consent:** optional, never pre-ticked sign-up checkbox, a toggle in Settings, a one-click **unsubscribe** (`/unsubscribe`, `List-Unsubscribe` headers) and a durable at-most-once queue (atomic claims, resumes after a crash,
  throttled, consent re-checked at send time). No open or click tracking.
- New permissions `notifications:manage` and `marketing:manage` (admin only). **Migration `0008_notifications_campaigns`**: apply it before deploying (`npm run migrate`). Campaigns need a verified sending domain at your
  e-mail provider (Resend's free tier only delivers to the account owner).

### Acquirer keys in the staff console ([ADR-0019](docs/adr/0019-acquirer-credentials.md), [`docs/acquirer.md`](docs/acquirer.md))

- **New `/admin` › Acquirer page (administrators only).** Configure, replace and remove the Stripe keys per mode. The platform now uses the keys saved there; the `STRIPE_*` variables remain only as a **legacy fallback** for
  a mode with nothing saved (live still never falls back to the sandbox). Keys are verified with Stripe before they are saved (a refused key, or one of the other mode, is not stored), encrypted at rest (AES-256-GCM, bound to
  their row), and never shown again (only `sk_live_…a1b2`-style hints), logged or returned.
- **A fresh single-use authenticator code is required in the request** for every change (and the typed word `LIVE` for live keys); wrong codes count against the sign-in lockout; the code is spent atomically with the write.
  Every change is audited (`admin.acquirer.*`) and e-mailed to all active administrators.
- **The gateway registry loads the saved keys before the server listens**, refreshes at once after a change and every 15 s for other instances, and keeps the gateways that work if a reload fails. Payments made with the old key
  keep working (refunds, cancels) after a rotation within the same Stripe account.
- New permissions `acquirer:read` and `acquirer:manage` (admin only). **Migration `0007_acquirer_credentials`**: apply it before deploying (`npm run migrate`), then enter the keys in the panel and delete the `STRIPE_*`
  variables from the server. `ENCRYPTION_KEY` now also protects these keys: back it up.

### Withdrawals in USDT ([ADR-0017](docs/adr/0017-usdt-payouts.md), [`docs/payments.md`](docs/payments.md))

- **Withdrawals are paid 100 % in USDT.** Merchants register wallets (Tron, Ethereum, BSC, Polygon, Solana; up to 5 active; unique per network and address) in the verification wizard or in Settings > Payouts
  (authenticator code + e-mailed code, then staff review). The bank-account forms are gone. Addresses are validated for their network (format and checksum, in the browser and on the server), encrypted at rest and shown masked.
- **A flat fee of US$5.00 is deducted from the amount** (US$100.00 -> 95.00 USDT), editable for the platform and per merchant, and frozen on each withdrawal. EUR balances convert at an EUR→USD rate that staff set
  (never guessed: refused while unset); USD converts 1:1. The minimum is US$100.00 / €100.00 (a setting per currency), checked in the balance's own currency before conversion and fee. The dialog previews the fee and the
  amount received with the same `quoteWithdrawal` the server uses.
- **`POST /api/payouts` is the most hardened route**: session + Origin + CSRF, required `Idempotency-Key`, verified e-mail, KYC, MFA, recent password step-up **and a fresh single-use authenticator code**, an approved wallet past
  a 24 h cooling-off, a 24 h pause after a password or two-factor change, per-withdrawal and rolling-24 h limits (per-merchant overrides), conditional updates and database constraints, audits with the request id, and e-mails on
  request, cancel, paid and failed. Threat model: `docs/security.md` §7.1.
- **Lifecycle:** `pending` -> `in_transit` -> `paid` (with the transaction hash) | `failed` (full credit-back); the merchant can cancel while pending (live: with a fresh code). Test mode is simulated.
- **Staff console:** Withdrawals desk (start, mark paid with a validated hash, mark failed; the full address only through an audited reveal), Payout settings (fee, minimums, rate, limits, pauses) and per-merchant Payout terms.
  New permissions `payouts:read`, `payouts:process`, `payout_settings:manage`.
- **Identity:** every country is accepted except CU, IR, KP and SY; Brazil asks for a CPF / CNPJ (check digits validated, alphanumeric CNPJ included).
- **Migration `0005_usdt_payouts`** (wallet columns, payout fee/USDT/rate/idempotency columns and constraints, `payout_settings`). Apply it (and `0003`, `0004`) before deploying this build (`npm run migrate`), then set the EUR→USD
  rate in the admin panel before anyone withdraws from a euro balance. The table is still called `bank_accounts` (historical name).
- **Changed copy:** the merchant security log, the legal terms and the KPI "Payouts" section talk about wallets and USDT.

### Identity documents by country ([ADR-0018](docs/adr/0018-kyc-documents-by-country.md), [`docs/kyc-documents.md`](docs/kyc-documents.md))

- **The "Upload your documents" step follows the merchant's country.** A catalogue (`shared/src/kyc-countries.ts`) lists, per country and business type, the documents that fill each slot, with
  local names and sides: Brazil asks for an **RG** (front + back) or a **CNH** (one file) and a _comprovante de residência_; a Brazilian company adds the **Cartão CNPJ** and the
  Contrato Social / CCMEI / Requerimento de Empresário; explicit rules for 23 countries (US, UK, Portugal, Germany, France, Spain, Italy, Netherlands, Ireland, Mexico, Argentina, Colombia,
  Chile, Peru, Uruguay, India, UAE, Nigeria, South Africa, Japan, Canada, Australia, Brazil) and generic rules for the rest. **The catalogue must be validated by compliance per country.**
- **The server judges every upload** (`type`, `kind`, `side`) against the rules of the account's stored country, under the account lock; the same function decides the step and the submit. One kind
  per slot; a newer file for the same kind and side replaces the old one. A change of country **keeps** the files but they stop counting, are listed to the merchant, and cannot pass the submit.
- **Staff review** shows each file's kind and side, files uploaded under other rules, and the country's checklist.
- **Migration `0006_kyc_document_kinds`** (`kyc_documents.kind` / `.side`, a unique index per slot/kind/side, the new slot `company_tax_registration`). Apply it before deploying this build (`npm run migrate`).
  Existing files keep working (they satisfy their slot). Companies in the US now also upload the IRS EIN letter.

### Blocking a merchant account ([ADR-0016](docs/adr/0016-account-blocking.md))

- **Staff can block and unblock a merchant** from the console (Merchants → a merchant → **Account status**; permission `merchants:block` for reviewers and admins, a fresh authenticator code and, for a block,
  a required **internal note** that is never shown to the merchant). Idempotent, audited (`admin.merchant.blocked|unblocked`, staff id + note), and the owner is e-mailed. The list shows a **Blocked** badge
  and filters by it (`?blocked=true|false`); the overview counts blocked merchants.
- **What it stops:** the whole payments API `/v1` (every call, test and live keys, `403 account_blocked` with the support address), payouts (test and live), every change of payout accounts, payment links and
  simulated payments from the dashboard, new API keys, and new charges on links that are still open (the hosted page answers "not found" and reveals nothing). **What it keeps:** sign-in and every read,
  refunds from the dashboard, revoking keys and managing webhook endpoints, outbound webhooks, and the booking of charges already in flight.
- **Enforced twice:** a route guard (and the API-key plugin) plus a check inside the services that decide about money, under the account row's lock, so no payout or payout-account change can slip in after a
  block commits (race tests; one fails if the lock is removed).
- **Merchant notice:** `account.blocked` on the session (never the reason) shows a non-dismissible notice on every dashboard page, and in the create-payment and payout dialogs, with
  `support@cajusub.com.br` (one constant in `@cashew/shared`, used by the banner, the API message, the e-mails and the docs). New error code `account_blocked`.
- **Migration `0004_account_block`** (accounts: `blocked_at`, `blocked_by`, `block_reason`, a consistency `CHECK`, a partial index). Apply it to a database before deploying this build (`npm run migrate`).

### Configurable fees ([ADR-0015](docs/adr/0015-configurable-fees.md), [`docs/fees.md`](docs/fees.md))

- **Fees are data, not constants.** Rates (a percentage plus a fixed amount) are configured **per merchant, payment method, currency and number of installments**, with platform defaults for everybody else.
  The fee is the percentage first (half up, integers), then the fixed amount, never more than the payment: **5 % + $1.00 on $100.00 → fee $6.00, net $94.00**. One rule is chosen per payment: a merchant rule beats a
  platform rule, then installments > method > currency (the arithmetic and the choice are shared, pure code in `@cashew/shared`).
- **Applied everywhere, frozen on the payment.** The fee is looked up in the same transaction that books the payment (dashboard sandbox payments and hosted checkout), and the rate is stored on it
  (`payments.installments`, `fee_percent_bps`, `fee_fixed`); a later change never rewrites a past payment, the ledger, balances, the overview or the KPI report. Refunds keep today's policy (the fee is not returned).
- **Migration `0003_fee_rules`** adds the `fee_rules` table (RLS, grants, `CHECK`s, unique key) and seeds the two platform defaults with the old constants (USD 2.9 % + 30¢, EUR 1.5 % + 25¢): behaviour is identical until staff change something.
  Apply it to a database before deploying this build (`npm run migrate`).
- **Staff console.** Administration → **Fees** (platform defaults) and Merchants → a merchant → **Pricing** (custom rates, the rates that apply with a Custom/Default badge, a server-side **fee calculator**).
  New permissions `fees:read` (every role) and `fees:manage` (admin only, plus a fresh authenticator code for each change); changes are audited (`admin.fees.rule_set` / `admin.fees.rule_deleted`, before/after).
  API: `GET /api/admin/fees/defaults`, `GET /api/admin/merchants/:accountId/fees`, `GET /api/admin/fees/preview`, `PUT /api/admin/fees/rules`, `DELETE /api/admin/fees/rules/:id`.
- **Merchants** read their own rates, read-only, in Settings → **Pricing** (`GET /api/account/pricing`).
- Installments are supported end to end (rules, resolution, the count stored on each payment, the console), but every payment is a single payment (`1`) until an installment checkout exists.

### Staff console (`/admin`)

- **API `/api/admin`** (backend; the web app is built separately): overview, merchants (search, detail with live totals and ledger balance), sales across all merchants (filters, search, keyset pagination),
  identity verification queue and history with the decrypted application and document downloads, payout-account review, audit trail and team. Contract in `shared/src/admin.ts`
  ([ADR-0014](docs/adr/0014-staff-console.md), operator guide [`docs/admin.md`](docs/admin.md)).
- **A separate realm.** New tables `staff_users`, `staff_sessions`, `staff_login_challenges` (migration `0002_admin_console`; RLS deny-all, grants per table, no DELETE on staff), own cookie
  (`__Host-cw_admin`), own CSRF secret; merchant and staff sessions never authenticate on each other's API. Password then a **mandatory authenticator code** at every sign-in, 15 min idle / 8 h absolute
  sessions, **step-up** (a code from the last 5 minutes) for every decision, roles `support` / `reviewer` / `admin` from one table in `@cashew/shared`, every route permission-checked.
- **Least data, full trail.** Payout accounts show holder + masked label only; reading an application or a document and every decision is audited (`admin.*`, staff id, no e-mail/secrets). Decisions only apply to
  what is waiting for review (two reviewers at once: one decision, one 409); a payout account is approved only for a verified business; `accounts.kyc_reviewed_by` records who decided.
- **Provisioning** with `npm run admin:create` / `admin:reset` (one-time temporary password + authenticator secret, no secret arguments; allowed in production). Optional `ADMIN_ALLOWED_IPS` (404 for other
  addresses). `X-Robots-Tag: noindex, nofollow` on `/admin` and `/api/admin`.
- **Security fix (also merchants):** `checkTotp` validated every candidate time step against the current time (otplib's `check` ignores `epoch`), so a code that was just used could be accepted once more as the
  "next" step. It now generates the code of each candidate step and compares it; a used step can never be reused.
- New error code `password_change_required`. `approveKyc` / `rejectKyc` take an optional reviewer id and `via: 'review'`; `approvePayoutAccount` / `rejectPayoutAccount` an optional `{ staff: true }`.

### Database: SQLite -> PostgreSQL (Supabase)

- **One engine: PostgreSQL 15+.** `node:sqlite` is gone. The backend uses `pg` (node-postgres) through an async `Db` (`await db.one/all/run/tx/ping`, `?` placeholders converted to `$n`, `tx` on one dedicated
  connection with savepoints for nesting and a bounded retry on deadlock). `int8`/`numeric` parse to JS numbers and an unsafe integer throws. `@typescript-eslint/no-floating-promises` is an error for the backend.
  Decisions, locking table and follow-ups: [ADR-0013](docs/adr/0013-postgresql-on-supabase.md) (ADR-0003 superseded).
- **Schema.** A single clean baseline `0001_init` (the SQLite history is collapsed). Timestamps stay `TEXT` (ISO-8601 UTC; `timestamptz` is a follow-up), money is `BIGINT`, e-mail uniqueness is a unique index on
  `lower(email)`, `AUTOINCREMENT` became identity columns, `INSERT OR IGNORE/REPLACE` became `ON CONFLICT`, the payment search folds accents with `lower()` + `translate()` (no extension).
- **Security model.** Role `cashew_app` (database/app-role.sql): not superuser, no CREATEDB/CREATEROLE/BYPASSRLS, least-privilege grants per table, timeouts per role. `ledger_entries` and `audit_log` are append-only
  (no UPDATE/DELETE privilege + a trigger for everybody). Row Level Security on every table with a policy only for `cashew_app`; `anon`, `authenticated`, `service_role` revoked (today and by default for new
  objects), so the Supabase Data API reaches nothing. Production requires TLS (`DATABASE_URL`, optional `DATABASE_CA_CERT`), the role `cashew_app`, and refuses `DATABASE_ADMIN_URL` on the server.
- **Concurrency.** Every critical section is explicit (payout: account row lock; provider events: `ON CONFLICT` + session row lock; idempotency keys: `ON CONFLICT`; audit chain: advisory lock right before COMMIT;
  TOTP replay / attempt counters / lockout: conditional or locked updates). Fixed along the way: a payout instant is taken after the lock (parallel payouts could overspend), a parallel failed login can no longer lift a
  lock, parallel wrong codes can no longer exceed the attempt cap, sandbox confirmations that lose a race answer 409.
- **`database/schema.sql`** is paste-ready for the Supabase SQL Editor (idempotent) next to `database/app-role.sql`; both are tested (the file equals the migrations through the catalogs, RLS/grants, append-only rules).
  `npm run db:create` / `npm run migrate [-- --print]` use `DATABASE_ADMIN_URL`; the server never migrates and refuses to start on a database that is behind.
- **Local development without Docker.** `npm run dev:db` (embedded PostgreSQL on 127.0.0.1:54329, data in `backend/data/pg`); `npm run dev` starts it first; `npm run setup` writes `DATABASE_URL`/`DATABASE_ADMIN_URL`.
  `backend/data/cashew.db` is left untouched as a backup (its data is not migrated).
- **Tests on a real PostgreSQL** (embedded-postgres, started once per run, one database per test file cloned from a migrated template, torn down at the end), including race tests on two server instances
  (20 parallel payouts against a balance that allows 3, audit-chain forks, idempotency, TOTP replay, attempt caps, lockout). CI needs no service container.

### Deployment: Render + Supabase (single origin)

- **Production mailer (SMTP).** `SmtpMailer` (nodemailer) behind the `Mailer` interface: `MAIL_DRIVER=smtp|console`, `SMTP_HOST/PORT/SECURE/USER/PASS`, `MAIL_FROM`, `MAIL_REPLY_TO`. TLS enforced
  (STARTTLS required or implicit TLS, certificate always verified, TLS 1.2+), pooled connections with timeouts, background queue with bounded retries and exponential backoff for temporary errors (no retry for
  5xx/credentials/TLS), CR/LF header-injection rejection, multipart text + branded HTML for every message (the text-only mails get the shell too), `Auto-Submitted` / `X-Auto-Response-Suppress`, Message-ID on the sender
  domain. Logs carry only a message id, a masked recipient, the template kind and the outcome. A boot check logs a clear, secret-free hint and `/readyz` stays 503 until the transport works. Console mailer still refused in production.
- **Single-origin serving** of `frontend/dist`: explicit routes for every built file (no traversal, dotfiles or listing), `/assets/*` immutable for a year, everything else revalidated, build-time Brotli/gzip
  (`frontend/scripts/precompress.mjs`), SPA fallback for client routes, JSON 404 for unknown `/api`, `/v1`, `/webhooks` and for missing files, HEAD, HSTS (`max-age=31536000; includeSubDomains`) only for HTTPS requests through the trusted proxy,
  `Cross-Origin-Resource-Policy: cross-origin` for the e-mail logo only. Security headers moved to `plugins/security-headers.ts`; in production `WEB_DIST` defaults to `<repo>/frontend/dist` and the server refuses to start without the built app.
- **`TRUST_PROXY`** is now `false | true | <hop count> | <proxy IPs/CIDRs>` and required in production (Render: `1`). A hop count is converted to a function, because Fastify treats a bare number as "trust nothing".
- **Health and lifecycle.** `GET /healthz` (liveness) and `GET /readyz` (database `SELECT 1` with timeout, pending migrations, mail transport; 200/503; fixed words only), outside `/api`, no-store, not rate limited, not logged.
  Graceful shutdown on SIGTERM/SIGINT (drain in-flight requests up to 10 s, close the mail queue, timers and database pool), safe fatal handling of `uncaughtException` / `unhandledRejection` (sanitised log, non-zero exit).
  `X-Request-Id` is accepted when well formed, replaced otherwise, and echoed. Request URLs are logged with query values removed (`/reset-password?token=[redacted]`); errors go through `describeError`; credential-named keys are censored.
- **Production boot validation** reports every problem at once: https `APP_ORIGIN`, `COOKIE_SECURE`, explicit `TRUST_PROXY`, `MAIL_DRIVER=smtp` + SMTP/`MAIL_FROM`, placeholder secrets, dev-only switches (plus the database rules).
- **Render and containers.** `render.yaml` (Blueprint: Frankfurt, Starter, 1 GB disk for encrypted uploads, `/readyz` health check, every variable declared, secrets `sync: false`), multi-stage `Dockerfile` (non-root, production dependencies only,
  `HEALTHCHECK`) and `.dockerignore`. `npm run secrets:generate` prints fresh `ENCRYPTION_KEY` / `PASSWORD_PEPPER`.
- **Repository hygiene.** `.gitattributes` (LF, binary types), a stricter `.gitignore` (keys, certificates, editor and test output), `npm run check:secrets` (known key shapes, private keys, credentials in URLs,
  secret-looking assignments, high-entropy strings; documented placeholders and test fixtures allowed) wired into CI.
- **Verification.** `npm run smoke:prod` runs the BUILT server in production mode (real SMTP against a fake server, Postgres with TLS, an HTTPS front proxy) and drives Chrome through sign-up with the e-mailed code, sign-in,
  dashboard, every Developers tab, a sandbox payment, sign-out and the public pages, asserting zero CSP violations and zero console errors; CI job `deploy-check` also builds the Docker image.
- **Docs.** [`docs/deployment.md`](docs/deployment.md) and [`docs/deployment.pt-BR.md`](docs/deployment.pt-BR.md) (accounts and cost, GitHub, Supabase, secrets, Render, domain, e-mail with SPF/DKIM/DMARC for Resend, Postmark and Amazon SES,
  Stripe test mode, first run, go-live checklist, troubleshooting); README, `docs/environment.md`, `docs/architecture.md` (production topology) and `docs/security.md` §11 updated.

### Changed

- **Project reorganised into `backend/`, `frontend/`, `shared/` and `database/`** (preparing the deployment). `apps/api` → `backend/` (`@cashew/backend`), `apps/web` → `frontend/` (`@cashew/frontend`),
  `packages/shared` → `shared/` (`@cashew/shared`, same name). Root scripts, CI, docs and generators follow (`dev:api`/`dev:web` are now `dev:backend`/`dev:frontend`; use
  `-w @cashew/backend` / `-w @cashew/frontend`). The backend's environment file moved from the repository root to **`backend/.env`** (loaded with `--env-file=.env` from `backend/`;
  `npm run setup` creates it); `backend/data/` (database and uploads) moved with it, unchanged. ESLint now rejects imports between `frontend` and `backend`.
  See [`docs/project-structure.md`](docs/project-structure.md).
- `frontend/vite.config.ts` also reads `API_TARGET` from `frontend/.env(.local)` (a shell variable still wins; the default is unchanged).

### Added

- **`database/schema.sql`**: the complete current SQLite schema (24 tables, `STRICT`), generated from the migrations and including the `schema_migrations` rows, plus
  [`database/README.md`](database/README.md) (create, back up, restore, table list). `npm run db:schema` regenerates it, `npm run db:create` creates an empty database from it
  (refuses to overwrite). A backend test fails if the file and the migrations ever drift apart and checks that the app boots on a database created from the file.
- **Environment templates**: `backend/.env.example` (every backend variable, grouped, with required/optional, default, how to generate and development vs production values;
  dev-only switches flagged) and `frontend/.env.example` (no variable is required). The root `.env.example` was removed. New reference: [`docs/environment.md`](docs/environment.md).
- `docs/project-structure.md` and a `docs/README.md` index.

### Removed

- Stray scripts and output inside the web app folder (`req-*.sh`, `listloop.sh`, `retry429.sh`, `smoke.sh`, `s3.out`), build outputs and caches (`dist/`).
- Unused code: `MfaStatus`, `PAYOUT_CURRENCIES`, `STATUS_TONE` (payout accounts), `clientIp`, `describeError`, `formatTime`, `getPayoutDto`, `isLang`, `rowText`, `useFocusOn`, and
  unused CSS rules (`.method-tile`, `.docs-steps`, `.docs-check`, `.docs-inline-code`, `.docs-facts`, `.docs-compare`, `.section-title`, `.phone-row`, `.env-dot`, `.only-mobile`).

### Fixed

- **Creating a live payout no longer dead-ends in Settings / the verification page.** The Create payout dialog used to learn what was missing only by failing (no two-factor
  authentication, or no bank account in the currency) and then linked to `/settings` (Profile tab) or `/onboarding` (a "You're verified" page with no way to add a bank
  account). Live mode now shows a checklist before the user types, with a link per unmet item to the exact place (`/settings?tab=security`, `/settings?tab=payouts`,
  `/onboarding`), a disabled submit with the reason, and a refresh when the user comes back. Test payouts are unchanged and frictionless.

### Added

- **Search and filters on Payments.** A filter bar above the table finds a sale by customer e-mail (a customer "name" is part of the e-mail), description, payment id, amount
  (`48`, `48.70`, `$48.70`, `€1,272.40`), method/network or status word (several words are AND-ed, case- and accent-insensitive, `/` focuses the box, `Esc` clears it), by **created date**
  (the viewer's local calendar days, quick ranges Today / 7 / 30 / 90 days / This month, validated) and by **method** (Visa, Mastercard, Apple Pay, Google Pay), next to Status and
  Currency. State lives in the URL (`?q=&status=&currency=&method=&from=&to=`; invalid values are ignored), changing a filter restarts pagination, the previous rows stay visible while
  results load, active filters show as removable chips, an empty search has its own state, and matches are highlighted (text nodes only, never HTML). The footer reads "Showing 25 of 143
  payments matching your filters". **Export CSV now exports exactly the filtered list** (all pages, up to 5,000 rows, filters listed before the download, a warning when it is cut).
  API: `GET /api/payments` gains `q`, `method`, `createdFrom` (inclusive), `createdTo` (exclusive) and an opt-in `includeTotal=true` (bounded `total`/`totalCapped` on the first page; without it the response is unchanged); the query is now strict
  (unknown parameters answer 400). Words are bound as escaped LIKE parameters (no wildcard or SQL injection), every query stays scoped by account and mode, the existing index serves the
  main path (no migration), and the search text is masked in request logs. See [`docs/api.md`](docs/api.md) and [`docs/payments.md`](docs/payments.md).
- **Merchant webhooks are now delivered, signed and verifiable (ADR-0011, [`docs/webhooks.md`](docs/webhooks.md)).** Events `payment.succeeded | failed | refunded`, `payout.paid | failed`
  and `webhook.test` are written to a transactional outbox (migration `0006`: `webhook_events`, `webhook_deliveries`, per-mode endpoints, rotation and health columns) in the same
  transaction as the state change, and a background dispatcher sends them with `Cash.ew-Signature: t=<unix>,v1=<HMAC-SHA256(secret, "<t>.<raw body>")>` (one `v1` per active
  secret), `Cash.ew-Event-Id|Event-Type|Delivery-Attempt` headers, 8 attempts with backoff from 1 min to 24 h, redirects never followed and automatic disabling after 20
  consecutive failed deliveries. Egress is hardened at send time: URL re-validation, own DNS resolution, every answer must be public, connection to the validated IP (no rebinding),
  ports 443/8443, TLS verified, capped response. Signing secrets are now `cwhs_…` (existing `whsec_…` secrets keep working), shown once, rolled with a 24 h overlap
  (`POST /api/developers/webhooks/:id/rotate-secret`, step-up required). New dashboard routes: deliveries, event payload, send test event, resend. New env flag
  `WEBHOOK_ALLOW_PRIVATE_TARGETS` (development only, boot fails in production) accepts `http://localhost` targets.
- Developers > Webhooks: endpoints per Test/Live mode, "Events to send" as one wrapping group of chips, status and last delivery, **Send test event**, **Roll secret**, Re-enable,
  **Recent deliveries** with payload viewer and Resend. A **Webhooks** group in the documentation (setup, events, payloads, headers, HMAC verification with test vectors and a
  signature calculator, retries, safe handling, testing, troubleshooting, security) and a webhook receiver in the Example project.
- Dashboard: the Card tile is split per card network (Visa, Mastercard), each with its own approval rate, approved/total, volume and trend; the overview API returns `cardBrands`. Approval is now `succeeded` or `refunded` over all payments (refunds no longer lower the rate); Home lists only card, Apple Pay and Google Pay.
- `GET /api/payouts/readiness?mode=&currency=` (session, strict query, `no-store`, 120/min): per-requirement status (`identity`, `two_step`, `bank_account`), `canPayout` and the
  masked destination. Advisory: `POST /api/payouts` enforces the same predicates (`modules/payments/payout-requirements.ts`) and stays the authority. Shared schema
  `PayoutReadinessSchema` in `packages/shared`.
- Settings > **Payouts** tab (`/settings?tab=payouts`): one slot per currency (USD, EUR) with the account, its status badge (In review, Approved, Rejected with the reason), "Add <currency> payout
  account" (disabled with an explanation while two-factor authentication is off or the currency already has one) and Remove. The bank form is the shared `features/bank-accounts` module (same
  validation as the verification wizard); the verification page links to it after approval.
- **Payout accounts have a review lifecycle** (migration `0007_payout_accounts`): `status` `in_review` -> `approved` | `rejected` (+ `reviewed_at/by`, `rejection_reason`); **live payouts only go to an
  approved account** (`payout_account_not_approved` 409), readiness reports the state ("Your USD payout account is in review"). **One active account per currency** (`payout_account_exists` 409,
  partial UNIQUE index). Existing accounts are backfilled (approved when their business was; duplicates per currency are retired, newest kept).
- **Adding a payout account after approval needs two factors**: `POST /api/payout-accounts/requests` (stores the details encrypted, e-mails a 6-digit code), `.../:id/confirm` (e-mail code **and**
  authenticator code in one call; 5 attempts; a wrong TOTP counts against the sign-in lockout; no replay), `.../:id/resend` (30 s cool-down, 5 sends); removal (`POST /:id/remove`) needs the authenticator
  code and a recent password. Branded e-mails (Caju logo): code, "received, in review", decision, removal. The verification-wizard bank routes refuse once the business is approved. See ADR-0012 and
  `docs/security.md` §6.
- `approvePayoutAccount` / `rejectPayoutAccount` (state-checked, transactional, audited, e-mailed) for the future staff tool, `approveKyc` approves the accounts added in the wizard in the same
  transaction, and dev-only `POST /api/dev/payout-accounts/:id/approve|reject`. Approval is performed by Cash.ew staff through an internal tool that is not part of this repository yet.
- Shared contract `packages/shared/src/payout-accounts.ts`; new error codes `payout_account_exists`, `payout_account_not_approved`, `request_expired`.

### Changed

- Webhook endpoints are **per mode** (existing ones became Test endpoints) and the limit of 5 applies per mode. `GET /api/developers/webhooks` accepts `?mode=`; new signing secrets use the `cwhs_` prefix.
- **A card payment is either approved or rejected; there is no "pending" payment (ADR-0010).** An unpaid hosted-checkout link is now a _checkout session_
  (new `checkout_sessions` table, migration `0005`), not a payment. The payment row (`succeeded` | `failed`, later `refunded`) is created, with the session's id, when
  the customer's card attempt has an outcome. `PAYMENT_STATUSES` no longer contains `pending`; the `payments.status` CHECK was rebuilt accordingly. Existing pending
  rows move to `checkout_sessions` (ids, expiry and provider references preserved); sessions that merely expired or were cancelled stop being "failed" payments.
- `PaymentSession.status` (`/v1/payment-sessions`, public checkout) is now `open | succeeded | failed | refunded | expired`; `?status=pending` answers 400.
  Expired sessions create no payment (audit event `payment_session.expired`).
- Dashboard: the Home "Pending" tile and the Approved/Pending chart tab are gone (three tiles remain: Approved, Available balance, Refunded); the overview no longer
  returns `pending` / `pendingSeries`; Payments has no "Pending" filter or badge. Balance "pending" (funds not yet settled) and payout statuses are unchanged.

### Added

- Developers > Documentation is now a grouped, two-level reader (Get started, Payments, Account, Testing, Results & reliability, Launch, Tools): a left tree, one topic at a
  time with breadcrumb and previous/next, an "On this page" rail with scroll-spy, grouped keyboard-navigable search, and deep links
  (`?tab=docs&doc=create-payment#parameters`, back/forward work; old `doc=create` / `#docs-errors` links still resolve). The page-wide "Expand all / Collapse all" was removed.
  Topics and sub-sections are typed data (`sub` blocks, `content/tree.ts`); the AI files are generated from the same tree. See `docs/developer-portal.md`.
- Developers > **Example project** tab: a complete, runnable shop (HTML + JavaScript and a zero-dependency Node.js server that holds the secret key) with a file tree, syntax
  highlighting, per-file Copy, a dependency-free "Download project (.zip)" built in the browser, a "Run it in 4 steps" panel and a flow diagram. The server computes prices,
  uses an Idempotency-Key per order, reads the real status from the API, and is covered by tests that run the real `server.js` against a fake Cash.ew API.
- **KPI dashboard** (`/kpi`, sidebar item "KPI"): sales, best days and hours (weekday x hour heatmap in the viewer's time zone), approval and decline reasons (neutral wording),
  refunds, payouts, privacy-safe customer counts, generated insights, comparison with the previous period and a CSV download. New internal endpoint `GET /api/kpi`
  (session only, strict query, `no-store`), shared contract `packages/shared/src/kpi.ts`, `BarChart` and `Heatmap` chart components, `npm run seed:kpi` (dev only).
  Definitions: [`docs/kpi.md`](docs/kpi.md).
- Sign-up now proves the e-mail first: `POST /api/auth/signup/start|verify|resend` with a 6-digit code (HTML + text e-mail with the Caju logo and Cash.ew wordmark),
  the account is created only after the code is verified and the user lands in the dashboard signed in. Registered addresses get an identical response (no enumeration);
  accepted Terms/Privacy versions are recorded. The one-step `POST /api/auth/signup` was removed (ADR-0009).
- Hosted checkout (web): public `/pay/:id` and `/pay/:id/complete` pages in a minimal layout, lazy-loaded. Stripe Payment Element (cards) via Stripe.js loaded from
  js.stripe.com, an amber test-mode banner with copyable test cards (test mode only), a clearly labelled simulated checkout when the sandbox gateway is active,
  and a return page that polls our own status endpoint (never `redirect_status`).
- Dashboard "Create payment" dialog (USD/EUR, optional description and email) that returns a shareable checkout link; "Add a simulated payment instantly" stays
  available in test mode.
- Developers > Documentation tab: sticky table of contents, cURL / Node.js / Python samples for every endpoint, test cards, error codes, rate limits and a going-live
  checklist. The Vite dev server now also proxies `/v1` and `/webhooks`.
- Documentation tab extras: live request builder (cURL, Node.js, Python, PHP, Go; follows the header's Test/Live mode, never accepts a secret key), search, scroll-spy table of
  contents with deep-linkable anchors, "What you'll see" responses and "Common mistakes" per endpoint, a first-payment checklist and an end-to-end smoke-test script.
- "Use with AI": copy or download `cashew-llm.md` (master prompt + full API reference) generated from the same typed docs data; static `/llms.txt` and `/llms-full.txt`
  produced by `npm run docs:llm -w @cashew/web` (a test fails when they are stale).
- New monorepo (`apps/api`, `apps/web`, `packages/shared`) replacing the previous prototypes.
- Authentication: simple sign-up (contact details + email + password), Argon2id + pepper, server-side sessions, CSRF + Origin protection,
  lockout, email verification, password reset, TOTP 2FA with backup codes, step-up re-authentication, session management, hash-chained audit log.
- KYC wizard inside the authenticated app; encrypted documents and bank details.
- USD / EUR balances on an append-only ledger, payments, payouts (test and live modes), API keys and webhooks.
- Phone numbers: country selector with per-country formatting and validation (libphonenumber), stored as E.164.
- Default profile picture (`apps/web/src/assets/images/default-avatar.png`) replaces initials in the sidebar user card and header; initials remain as fallback.
- Card payments show their network (Visa / Mastercard).
- Stripe-inspired web app and design system (light/dark).
- Card payments (USD / EUR) through Stripe PaymentIntents with separate test and live modes: payment sessions created with secret API keys
  (`/v1`, idempotency keys, per-key rate limits), hosted checkout (Stripe Payment Element, card data never touches the API), signed Stripe
  webhooks as the source of truth (deduplicated, amount/currency/mode verified, one transaction), full and partial refunds, 24 h expiry,
  and a built-in sandbox gateway when no Stripe test key is configured. Live mode answers `503 gateway_not_configured` without live keys.
  Stripe credentials are prefix-checked at boot. Relaxed CSP only for the hosted checkout (`/pay/*`).
- Documentation: architecture, security model, API reference, ADRs, CI workflow.
