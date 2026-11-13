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
| Get started           | Overview, First payment in 5 minutes, Authentication, Quickstart, Example project                                                                                                          |
| Payments              | Create a payment, Retrieve a payment, Hosted checkout, Idempotency & retries, Refunds                                                                                                      |
| Account               | Balance                                                                                                                                                                                    |
| Webhooks              | Overview, Set up an endpoint, Events, Event object & payloads, Request headers, Verify signatures, Delivery & retries, Handle events safely, Test your endpoint, Troubleshooting, Security |
| Testing               | Test mode & test cards, Smoke test                                                                                                                                                         |
| Results & reliability | Getting the result: webhooks or polling, Errors, Rate limits                                                                                                                               |
| Launch                | Going live                                                                                                                                                                                 |
| Tools                 | Use with AI                                                                                                                                                                                |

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

A complete, runnable shop that already uses the payment API: `frontend/src/features/developers/example/files/`.

| File                                                                       | Purpose                                                                                    |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `server.js`                                                                | Node >= 18, **zero dependencies**. Holds the secret key, talks to `/v1`, serves `public/`. |
| `public/index.html`, `app.js`, `complete.html`, `complete.js`, `style.css` | The browser part (plain HTML/JS/CSS; `textContent` only; no CDN; strict CSP).              |
| `package.json`, `env.example` (shipped as `.env.example`), `README.md`     | Project metadata, placeholders only, setup and production notes.                           |

**Why a server file:** a secret key must never reach a browser. The server computes the amount from its own catalogue, creates the session with an
`Idempotency-Key` per order, returns only `{ checkoutUrl, orderId }`, and reads the real status with `GET /v1/payment-sessions/:id`.

**Single source of truth.** The files above are real files. `example/project.ts` imports them with Vite `?raw`; the viewer, the per-file Copy button and
the zip download all use `projectFiles(base)`, so they always show the same bytes. Only the `CASHEW_BASE_URL` line of `.env.example` is replaced by the
app's own origin (the same convention as the Documentation tab). `env.example` has no leading dot in the repo because Vite refuses to import `.env*` files.
The zip is built in the browser by `example/zip.ts` (STORE method, CRC-32, UTF-8 names, all files under `cashew-example-shop/`).

**Tests.**

- `example/server.test.ts` (Node environment): starts the **real** `server.js` as a child process against a fake Cash.ew API and checks server-side
  pricing, Authorization/Idempotency-Key/returnUrl, validation, upstream errors (401/400/403/409/429/5xx/timeout/refused/garbage), path traversal,
  405/413/415, security headers, host/origin checks, `.env` loading and start-up refusals, and that the key is never logged.
- `example/zip.test.ts` and `project.test.ts`: zip structure parsed back by an independent reader, CRCs, system `unzip -t`, files on disk == files shown ==
  files in the zip, hygiene rules for the shipped code. `example.test.tsx`: the rendered tab. `src/test/whitelabel.test.tsx` scans every file and the tab.
- End-to-end in a browser (manual, with Playwright): sign up, create a test key, download the zip, unzip, `node server.js`, pay on the simulated checkout,
  see "paid", refund, and a declined payment.

When you change an example file, nothing else needs syncing; run `npm test -w @cashew/frontend`. Keep copy free of any processor names.
