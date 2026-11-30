# Developer portal (Developers page)

The **Developers** page (`frontend/src/features/developers`) has four tabs: **API keys**, **Webhooks**, **Documentation** and **Example project**.
Selected tab = `?tab=keys|webhooks|docs|example` (keys is the default and has no parameter).

## Documentation tab

A Stripe-docs style reader: a grouped tree on the left, **one topic at a time** in the middle (breadcrumb, previous/next at the bottom) and an
"On this page" rail with scroll-spy on the right (screens >= 1320 px; a disclosure above the topic from 1000 px; below that the tree folds into a
"Browse topics" button). Search covers every topic and shows grouped, keyboard-navigable results.

URL = `?tab=docs&doc=<topic-id>#<sub-section-id>` (for example `?tab=docs&doc=create-payment#parameters`). Navigating pushes a history entry, so
back/forward work; the heading of the new topic gets focus and the page returns to the top. Unknown ids open **Overview**. Old ids and links
(`doc=create`, `#docs-errors`) still resolve (`LEGACY_TOPIC_IDS`). There is no page-wide "expand all": each collapsible table is independent.

| Group                 | Topics                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Get started           | Overview, **What do you want to accept?**, First payment in 5 minutes, Authentication, Quickstart, Example project                                                                         |
| Cards                 | Cards, Apple Pay and Google Pay                                                                                                                                                            |
| Local payments        | MB WAY (Portugal · EUR), **Pix (Brazil · BRL)**                                                                                                                                            |
| Payments API          | Create a payment, Retrieve a payment, Hosted checkout, Idempotency & retries, Refunds                                                                                                      |
| Account               | Balance                                                                                                                                                                                    |
| Webhooks              | Overview, Set up an endpoint, Events, Event object & payloads, Request headers, Verify signatures, Delivery & retries, Handle events safely, Test your endpoint, Troubleshooting, Security |
| Testing               | Test mode & test cards (and Test MB WAY, Test Pix), Smoke test                                                                                                                             |
| Results & reliability | Getting the result: webhooks or polling, Errors, Rate limits                                                                                                                               |
| Launch                | Going live                                                                                                                                                                                 |
| Tools                 | Use with AI                                                                                                                                                                                |

The groups answer "what do you want to process?" first (**Cards**, **Local payments**) and the API reference second. Every topic id of earlier versions is kept (`mbway`, `create-payment`, `refunds`…),
so old links still work. The same page serves the dashboard (`/developers?tab=docs`) and the public documentation (`/docs`, no sign-in).

### "What do you want to accept?" (the chooser) and finding a method

The topic `accept` has one interactive block, `{ t: 'chooser' }` (`Chooser.tsx`). The reader picks **where the customers are** (anywhere / Portugal / Brazil) and **how they pay**, and gets the exact request (language
tabs), the facts that matter (currency, what to send, what the customer gives, test data, states, webhooks, refunds, limits) and a link to the guide. Everything comes from one list, `content/choose.ts`
(`REGIONS`, `ACCEPT_OPTIONS`), which is also what the search reads and what the AI kit prints (every option, as Markdown): to add a method, add an option there and its guide topic, nothing else
(`pix.test.ts` checks that each option points at an existing topic under its own title and that its request is accepted by the real request schema).

The search finds a method by its name, country, currency, states and error codes (`pix`, `brl`, `cpf`, `med`, `brazil`, `copia e cola`, `brl_requires_pix`, `portugal`, `nif`, `apple pay`…): it indexes the full text of every
topic and of the chooser, and the Portuguese the reader sees as well as the English.

### Adding a topic or a group (one content file + two registration lines)

All content is typed data in `docs/content/` (see `docs/README.md` there). The tree is **derived** from it, and so are the AI files.

1. Write the section(s) as `DocSection` objects (`id`, `title`, `lead`, `blocks`) in a content file, exporting `(base) => DocSection[]`.
   Start a sub-section with `{ t: 'sub', id: 'my-part', title: 'My part' }`: it becomes a heading, an item of the tree and of "On this page".
   Blocks before the first `sub` are the topic introduction. Use `llm: false` on a section the AI kit should leave out (interactive tools).
2. `content/tree.ts`: add the function to `SECTION_SOURCES` and put the topic id(s) in a group of `GROUPS` (or add a group).
3. `npm run docs:llm -w @cashew/frontend` and commit the regenerated `public/llms*.txt`.

`content.test.ts` fails when a section is defined but not placed in a group, when a group names an unknown topic, or when ids/links are wrong.
Keep the white-label rule (no processor names or provider-shaped tokens): `src/test/whitelabel.test.tsx` renders every topic.

### The Webhooks group

`content/webhooks.ts` (topics) and `content/webhooks-samples.ts` (example events, verification code in Node.js / Python / PHP / Go, the openssl one-liner). Every number
(retry schedule, tolerance, limits) is imported from `shared/src/webhooks.ts`, the same constants the API uses, and the signature **test vectors** shown on the
"Verify signatures" page are asserted against the real signer in `backend/test/webhooks-signing.test.ts` and against the documented samples (which are executed:
Node.js, Python and the shell snippet) in `content/webhooks.test.ts`. Two block types exist for it: `samples` (language tabs for code that is not an API call, so no
secret key) and `sigcalc` (the Signature calculator: Web Crypto in the browser, nothing is sent anywhere, with a warning not to paste a live secret). Reference for
engineers: [`webhooks.md`](webhooks.md).

## Example project tab

**Three example checkouts**, chosen with a switcher (`?tab=example&checkout=card|wallets|mbway`, card is the default and has no parameter). Each is a complete, runnable
shop that already uses the payment API, downloadable as `cashew-example-shop-card.zip`, `-wallets.zip` and `-mbway.zip` (one top-level folder each).

| Checkout                           | What it is                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Card**                           | The base project: no `paymentMethod`. The hosted checkout shows the card form.                                                                                                                                                                                                                                                                                                  |
| **Card, Apple Pay and Google Pay** | The **same API call** as card (no code is needed: the wallets are part of the hosted card form and appear by themselves where the browser and wallet support them). A real, separate variant with its own page copy and a wallet checklist in its README; it never tells a merchant to register a domain (that is the platform's job, `payments.md`).                           |
| **MB WAY**                         | The page collects name, Portuguese mobile and NIF (rules in `public/mbway.js`, loaded by the page **and** by the server, which checks again); the server sends `paymentMethod: "mbway"` + `customer` (EUR only, cents; 23% VAT is added on top and shown, `mbway.md`). `PAYMENT_METHODS=card,mbway` sends `paymentMethods` instead and the customer chooses on the hosted page. |

**Composition (one base, three projects).** `example/files/` is the base project and **is** the card project (real files, so tests run them). `example/project.ts`
builds the other two with strict text edits from `example/compose.ts` (`replaceOnce`, `replaceRegion`, `insertBefore/After`: an anchor must be found exactly once, otherwise
the build throws, so a change to the base can never silently break a variant) and the fragments in `example/variants/<id>/` (README parts, `.txt` fragments of `server.js`,
the MB WAY page files, extra CSS). Wallets changes only `package.json`, `README.md` and `public/index.html`. MB WAY replaces the catalogue and `createCheckout` in `server.js`,
the page, and adds `public/mbway.js`. `projectFiles(base, variant)` / `zipEntries(base, variant)` are the only way to read a project: the viewer, Copy and the zip show the same
bytes. Only the `CASHEW_BASE_URL` line of `.env.example` follows the app's origin. `env.example` has no leading dot in the repo because Vite refuses to import `.env*` files.
The zip is built in the browser by `example/zip.ts` (STORE method, CRC-32, UTF-8 names).

**Try this checkout in test mode** (`example/TryCheckout.tsx`). A button per checkout creates a **TEST** payment session in the signed-in merchant's own account through the dashboard
endpoint (`POST /api/payment-sessions`, session cookie + CSRF, `useCreatePaymentSession`) with the request shown next to it (`sampleRequest` in `example/variants.ts`: `mode: "test"` is
part of the body; MB WAY uses the documented test customer `+351910000001`, NIF `123456789`; a toggle sends `paymentMethods: ["card","mbway"]` without a customer). The returned
`checkoutUrl` is opened in a new tab with `noopener,noreferrer` after `checkoutHref` (http(s) only) and a `/pay/` path check, and is kept as a link. With the header on **Live**, or
without the `payments:create` permission, or for a blocked account, the button is disabled with the reason; it can never create a live payment. Errors (429 with the wait, 403, 503,
network, validation) have their own messages. No key is typed, sent or shown.

**Why a server file:** a secret key must never reach a browser. The server computes the amount from its own catalogue, creates the session with an
`Idempotency-Key` per order, returns only `{ checkoutUrl, orderId }`, and reads the real status with `GET /v1/payment-sessions/:id`.

**Tests.**

- `example/server.test.ts` (Node environment): starts the **real** card `server.js` as a child process against a fake Cash.ew API and checks server-side
  pricing, Authorization/Idempotency-Key/returnUrl, validation, upstream errors (401/400/403/409/429/5xx/timeout/refused/garbage), path traversal,
  405/413/415, security headers, host/origin checks, `.env` loading and start-up refusals, webhooks, and that the key is never logged.
- `example/server.variants.test.ts`: writes **each composed project** to a temporary folder and runs its server: card and wallets send the same card session; MB WAY sends
  `paymentMethod: "mbway"` + the cleaned customer in EUR, refuses wrong details per field without calling Cash.ew, does not keep or log the details, offers no refund for MB WAY,
  supports `PAYMENT_METHODS=card,mbway`, and `public/mbway.js` agrees with the shared rules.
- `example/project.test.ts`: file lists, no secrets, zip round-trips with the bytes shown (all variants), README contents, hygiene of the shipped code, the request of the test button
  validated with the dashboard schema. `zip.test.ts`: zip structure. `example.test.tsx` and `example.checkouts.test.tsx`: the rendered tab, the switcher, the Try button in test
  and live mode, permission, errors, unsafe URLs. `developers.i18n.test.tsx`: Portuguese. `src/test/whitelabel.test.tsx` scans every file of every variant, the tab and `/docs`.
- End-to-end in a browser (manual, with Playwright): sign up, create a test key, download a zip, unzip, `node server.js`, pay on the simulated checkout,
  see "paid", refund, and a declined payment.

When you change an example file, nothing else needs syncing; run `npm test -w @cashew/frontend`. Keep copy free of any processor names. The base `server.js` is edited
through anchors used by `project.ts` (`/** Prices live on the server.`, `const ORDER_ID_RE`, `/** POST /api/checkout`, `return [200, { products: PRODUCTS }, path];`, the `refundable:` line and
the `import { fileURLToPath }` line): the tests fail loudly if one of them moves.

## Public documentation (`/docs`)

The Documentation and Example project tabs are also available **without an account** at `/docs` (shareable; it may be indexed). `?tab=example` selects the second tab; the open topic keeps
the dashboard's `?doc=<topic>#<section>` scheme (so deep links and back/forward work), and the tab title follows the open topic.

- **Route**: `app/router.tsx` (lazy), shell `layouts/PublicDocsLayout.tsx` (skip link, brand, "Documentation" title, language select, Sign in, Terms/Privacy), page
  `features/developers/PublicDocsPage.tsx`. It reuses `DocsPanel` and `ExamplePanel` (no copy of the content).
- **No session, no API call.** `SessionProvider.refresh` returns early on `/docs`, so there is no `/api/auth/session` probe and no 401 in the console. Every link that leaves the
  page is a plain `<a>` (a full page load starts the app and reads the session). `useMode()` answers test mode when there is no `ModeProvider`.
- **`DocsPlacement` (`docs/context.ts`)**: `'app'` | `'public'`. It decides the address of a topic (`docHref(topic, sub, placement)`: `/developers?tab=docs&doc=…` or `/docs?doc=…`), where a dashboard link
  leads (`publicLinkTo`: `/developers?tab=example` becomes `/docs?tab=example`, everything else `/login?next=…`), always shows the **test-mode** snippets with one line saying that live keys are in the
  dashboard, and replaces "Try this checkout in test mode" by **Sign in to try it in test mode**.
- **Sharing**: the Documentation tab of the dashboard has a compact **Public link** row (`PublicLinkRow`: `${origin}/docs` + Copy). The sign-in screens link to `/docs` next to Terms and Privacy.
- **Server**: `/docs` is a normal client route (an extension-less path gets `index.html`, same CSP); `backend/test/web-docs.test.ts` covers it.
- **Tests**: `features/developers/public.test.tsx` and `public.i18n.test.tsx` (both tabs, deep links, back/forward, unknown topic, sign-in links, Portuguese, and a fetch spy that must stay empty),
  `publicLink.test.tsx` (the row and the sign-in entry point).
