# Card payments (Stripe)

Merchants create **payment sessions** with a secret API key; the customer pays on a **hosted checkout page** that uses Stripe's
Payment Element; the result reaches Cash.ew through a **signed Stripe webhook**, which books the payment and the ledger.
Currencies: **USD and EUR** (accepted case-insensitively). Amounts are integers in minor units, from 50 to 99,999,999.

> **Card data never touches Cash.ew.** The card number, expiry and CVC are typed into Stripe's iframe and go from the browser to
> Stripe. Our API has no card fields, stores no card data and logs none. We keep the PaymentIntent id (`pi_…`), the card network
> (`visa` / `mastercard`, display only) and nothing else about the card. Do not add card inputs to this app (PCI scope).

## Architecture

```
 merchant server            Cash.ew API                          Stripe                 customer browser
      │ POST /v1/payment-sessions │                                 │                          │
      │ Authorization: Bearer sk_ │                                 │                          │
      │──────────────────────────▶│ insert checkout session (open, 24 h) │                          │
      │                           │ PaymentIntent.create (idempotencyKey = our payment id)     │
      │                           │────────────────────────────────▶│                          │
      │                           │◀────────────────────────────────│ pi_…, client_secret      │
      │◀──────────────────────────│ 201 { id, checkoutUrl, … }      │                          │
      │ redirect customer ───────────────────────────────────────────────────────────────────▶│
      │                           │◀──────────── GET /api/checkout/:id ───────────────────────│
      │                           │──────── publishableKey + clientSecret (while open) ──────▶│
      │                           │                                 │◀── Payment Element: card, 3-D Secure
      │                           │                                 │    (card data: browser → Stripe only)
      │                           │◀──── POST /webhooks/stripe/:mode  payment_intent.succeeded (signed)
      │                           │ verify signature · dedupe event id · check amount/currency/mode
      │                           │ one transaction: payment row created (succeeded), fee, ledger +amount / −fee
      │ GET /v1/payment-sessions/:id → status "succeeded"           │                          │
```

The **webhook is the source of truth** for success: the browser returning to the merchant (or to the status endpoint) is never
trusted. `GET /api/checkout/:id/status` only reports what the webhook already booked.

Code layout (`backend/src`):

| Path                                 | Responsibility                                                                                                                                                                |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modules/gateway/`                   | `PaymentGateway` interface, `StripeGateway` (injectable client), `SandboxGateway`, `GatewayRegistry` (`ctx.gateways.forMode(mode)`).                                          |
| `modules/checkout/service.ts`        | Create session; `applyPaymentSucceeded` / `applyPaymentFailed` / `applySessionCanceled` / `applyRefund` (idempotent, one transaction); refunds; expiry; public checkout view. |
| `modules/checkout/v1-routes.ts`      | `/v1` API for merchants' servers (API-key auth, idempotency, per-key limits).                                                                                                 |
| `modules/checkout/routes.ts`         | Dashboard "create payment link" and the public hosted-checkout endpoints under `/api`.                                                                                        |
| `modules/checkout/webhook-routes.ts` | `POST /webhooks/stripe/:mode` (encapsulated plugin with a raw-body JSON parser).                                                                                              |
| `plugins/api-key.ts`                 | `Authorization: Bearer sk_…` authentication.                                                                                                                                  |

## Test vs live

|                  | **Test mode**                                                                              | **Live mode**                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| API key          | `sk_test_…`                                                                                | `sk_live_…` (needs approved KYC at creation **and on every request**)                                             |
| Gateway          | Stripe with `STRIPE_TEST_*` if configured, otherwise the built-in **sandbox** (no network) | Stripe with `STRIPE_LIVE_*`. If not configured: `503 gateway_not_configured`. **Never** falls back to the sandbox |
| Cards            | Stripe test cards (below) or the sandbox's simulated card form                             | Real cards                                                                                                        |
| Money            | Simulated ledger and balances, settle after 2 minutes                                      | Ledger settles after 2 days (T+2); **payouts are still ledger-only**, see "Before production"                     |
| Webhook endpoint | `POST /webhooks/stripe/test` (secret `STRIPE_TEST_WEBHOOK_SECRET`)                         | `POST /webhooks/stripe/live` (secret `STRIPE_LIVE_WEBHOOK_SECRET`)                                                |
| Data             | `mode = 'test'` on every row                                                               | `mode = 'live'` on every row                                                                                      |

Test and live never mix: every query is scoped by account **and** mode. A test key cannot read, create or refund live payments and
vice versa (foreign or other-mode ids answer `404`). A webhook is only applied to a payment of the mode in its URL, and our own
metadata on the PaymentIntent (`cashew_mode`, `cashew_payment_id`) must agree too.

Stripe test cards (any future expiry such as `12/34`, any CVC, any postal code; also shown on the hosted page in test mode):

| Number                          | Outcome                                |
| ------------------------------- | -------------------------------------- |
| `4242 4242 4242 4242`           | Succeeds (Visa)                        |
| `5555 5555 5555 4444`           | Succeeds (Mastercard)                  |
| `4000 0025 0000 3155`           | Requires 3-D Secure                    |
| `4000 0000 0000 9995`           | Declined: insufficient funds           |
| `4000 0000 0000 0002`           | Declined: generic                      |
| `4000 0000 0000 0069` / `…0127` | Declined: expired card / incorrect CVC |

**Sandbox gateway** (test mode, no Stripe test key): the hosted page shows a simulated card form and calls
`POST /api/checkout/:id/sandbox-confirm` with a scenario (`success`, `requires_authentication`, `declined_funds`, `declined`). It runs
through the same `applyPayment*` functions as a webhook, so ledger, fees and audit behave identically. It exists only for sessions
created by the sandbox gateway in test mode; anything else answers `404`.

## Setting up Stripe

1. Create a Stripe account. Everything below starts in **test mode** (the Dashboard toggle).
2. Developers → API keys: copy the **Secret key** (`sk_test_…`) and **Publishable key** (`pk_test_…`).
3. Webhook, hosted: Developers → Webhooks → **Add endpoint** → URL `https://<your-api-host>/webhooks/stripe/test`; events
   `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.succeeded`, `charge.refunded`.
   Reveal the **Signing secret** (`whsec_…`).
   Webhook, local: install the [Stripe CLI](https://docs.stripe.com/stripe-cli), then
   ```bash
   stripe login
   stripe listen --forward-to localhost:4000/webhooks/stripe/test   # prints a whsec_… signing secret
   ```
4. Put the three values in `backend/.env` (never commit them) and restart the API:
   ```bash
   STRIPE_TEST_SECRET_KEY=sk_test_…
   STRIPE_TEST_PUBLISHABLE_KEY=pk_test_…
   STRIPE_TEST_WEBHOOK_SECRET=whsec_…
   ```
5. For live: repeat in live mode with `https://<your-api-host>/webhooks/stripe/live` and `STRIPE_LIVE_*`, **only after** the
   "Before production" items below.

The API logs which gateway each mode uses at boot, with masked keys (`sk_test_…ab12`). Without any Stripe variable everything still
works: test mode runs on the sandbox, live payments answer `503`.

### Environment variables (all optional)

| Variable                      | Must start with | Purpose                                         |
| ----------------------------- | --------------- | ----------------------------------------------- |
| `STRIPE_TEST_SECRET_KEY`      | `sk_test_`      | Platform secret key for test mode (server only) |
| `STRIPE_TEST_PUBLISHABLE_KEY` | `pk_test_`      | Sent to the browser for the Payment Element     |
| `STRIPE_TEST_WEBHOOK_SECRET`  | `whsec_`        | Verifies `POST /webhooks/stripe/test`           |
| `STRIPE_LIVE_SECRET_KEY`      | `sk_live_`      | Platform secret key for live mode               |
| `STRIPE_LIVE_PUBLISHABLE_KEY` | `pk_live_`      | Publishable key for live mode                   |
| `STRIPE_LIVE_WEBHOOK_SECRET`  | `whsec_`        | Verifies `POST /webhooks/stripe/live`           |

The process **refuses to boot** if a variable has the wrong prefix (a live key in a TEST variable, a publishable key where a secret
key belongs, …) or if a mode has only one of secret/publishable key. The error names the variable, never the value. Keys exist only in
the environment: never in the database, responses, audit events or logs. The hosted checkout URL is `<first APP_ORIGIN>/pay/<id>`.

## Merchant API in short

```bash
curl -X POST https://api.example.com/v1/payment-sessions \
  -H "Authorization: Bearer $CASHEW_SECRET_KEY" \
  -H "Idempotency-Key: order-1001" -H "Content-Type: application/json" \
  -d '{"amount": 4200, "currency": "eur", "description": "Order 1001", "returnUrl": "https://shop.example/thanks"}'
```

Send the customer to `checkoutUrl`. Read the result with `GET /v1/payment-sessions/:id` (or list them); refund with
`POST /v1/payment-sessions/:id/refunds`. Full reference: [`api.md`](api.md).

### Idempotency

Send `Idempotency-Key` (1–64 characters `A-Za-z0-9_-`) on `POST /v1/payment-sessions`. Same key and same request → the original
session again (`Idempotent-Replayed: true`, current state, client secret never included). Same key and a different request →
`409 idempotency_conflict`. Keys are scoped to the account, bound to the key's mode, kept 24 hours, and reserved _before_ the work
starts, so two concurrent requests with one key create one session. A request that fails (e.g. `502`) releases its key so you can
retry. The PaymentIntent itself is created with an idempotency key derived from our payment id, and refunds use
`cashew_refund_<payment>_<already refunded>_<amount>`, so retries (ours or the SDK's) never duplicate money movements.

### Limits

| What                      | Limit                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| Amount                    | 50 – 99,999,999 minor units, integers only                                                 |
| Currencies                | USD, EUR                                                                                   |
| Metadata                  | ≤ 10 keys; key ≤ 40 chars `[A-Za-z0-9_.-]`; value ≤ 200 chars. Sent to Stripe as `m_<key>` |
| Description / `returnUrl` | ≤ 200 / ≤ 2048 chars; `returnUrl` must be `https` (`http://localhost` allowed)             |
| Session lifetime          | 24 h, then `expired`                                                                       |
| API, per key              | 100 requests/min; 30/min for creating sessions. Failed authentication: 30/min per IP       |
| Public checkout, per IP   | 30/min page loads, 120/min status polls, 20/min sandbox confirmations                      |
| Webhook, per IP           | 600/min                                                                                    |
| Request body              | 100 KB (webhook 256 KB)                                                                    |

## State changes and failure handling

### Sessions vs payments

A **checkout session** (`checkout_sessions`) is a payment _link_; a **payment** (`payments`) exists only once a card was charged and has
an outcome. There is no "pending" payment (ADR-0010). The payment of a session reuses the session's id, so refunds, dashboard URLs and the
public API keep one stable id.

```
session   open ──(card attempt has an outcome)──▶ completed   (a payments row now exists)
          open ──(24 h without outcome, or provider cancels)──▶ expired   (NO payment row, nothing charged)

payment   (created by the first outcome) ──▶ succeeded | failed
          failed ──(a later successful retry on the same session)──▶ succeeded   (same row)
          succeeded ──(partial or full refunds)──▶ refunded                      (a success is never downgraded)
```

Merchant-facing `PaymentSession.status` = the payment's status once it exists (`succeeded | failed | refunded`), otherwise `open` or
`expired`. The dashboard's Payments, Home and overview only ever count payments; unpaid links are not listed there.

All state changes (webhook, sandbox confirmation, expiry, refunds) go through `applyPaymentSucceeded`, `applyPaymentFailed`,
`applySessionCanceled`, `applyRefund` and the expiry functions in `modules/checkout/service.ts`. Each one:

- runs in **one database transaction**, together with the dedupe row in `provider_events` (a failing transaction leaves no trace, so
  Stripe's retry of the same event works);
- is **idempotent**: the payment is created once and `failed → succeeded` happens once, a success is never downgraded, duplicates change nothing;
- verifies **amount, currency, mode** (and the `cashew_*` metadata) against our record. A mismatch is ignored and audited as
  `payment.mismatch`; no money moves;
- writes ledger `+amount` and `−fee` (fee: USD 2.9% + 30¢, EUR 1.5% + 25¢) available after the mode's settlement delay, and audit
  events `payment_session.created`, `payment_session.expired`, `payment.succeeded`, `payment.failed`, `payment.refunded` without secrets or personal data.

| Situation                                                                    | Behaviour                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stripe unreachable / errors while creating a session                         | The row is removed; the client gets `502 gateway_error`; nothing from Stripe is forwarded or logged except its error type/code. Safe to retry (same `Idempotency-Key`)                                                                                                                                                                                                     |
| Stripe refuses a refund (already refunded, too large)                        | `409 payment_not_refundable`, nothing booked. Network trouble: `502 gateway_error`, nothing booked                                                                                                                                                                                                                                                                         |
| Webhook with a bad/missing/stale signature                                   | `400`, no details, nothing processed                                                                                                                                                                                                                                                                                                                                       |
| Webhook for a PaymentIntent that is not ours, or an event type we do not use | `200`, ignored                                                                                                                                                                                                                                                                                                                                                             |
| Our processing fails (database error)                                        | `5xx`; Stripe retries with backoff for up to 3 days                                                                                                                                                                                                                                                                                                                        |
| Card declined                                                                | Webhook `payment_intent.payment_failed` → `failed` with `card_declined` / `insufficient_funds` / `expired_card`                                                                                                                                                                                                                                                            |
| Session not paid within 24 h                                                 | Expiry sweep (every minute, and lazily on every read) cancels the PaymentIntent and marks the session `expired`; **no payment is created** (nothing was charged). If Stripe says it was already paid, the session stays `open` until its webhook books it. A payment that still succeeds later is booked by its webhook (the card was charged)                             |
| Refund                                                                       | Through the gateway (Stripe refund, or sandbox). Full or partial (`amount` ≤ remaining). The ledger gets `−amount` immediately, the fee is not returned. Refunds are booked by "total refunded so far", so the API response and the `charge.refunded` webhook can arrive in any order without double counting. Status becomes `refunded` when the total reaches the amount |

## Finding payments (dashboard search and filters)

The Payments page has a filter bar above the table. Everything is done by `GET /api/payments` (contract in [`docs/api.md`](api.md#searching-and-filtering-payments-get-apipayments)); the dashboard keeps the state in the URL:
`/payments?q=&status=&currency=&method=&from=&to=` (plus `payment=<id>` for the drawer), so a filtered view survives a reload, back/forward and sharing the link. Invalid values in the URL are ignored.

| Control           | What it does                                                                                                                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Search payments   | Customer e-mail (a customer "name" lives inside the e-mail: `maria.garcia`), description, payment id, amount (`48`, `48.70`, `$48.70`, `€1,272.40`), method/network and status words; several words are AND-ed. Press `/` to focus it, `Esc` to clear. Sent after a 300 ms pause, never per keystroke. |
| Status, Currency  | As before. Statuses are `succeeded`, `failed`, `refunded`: there is no pending payment.                                                                                                                                                                                                                |
| Method            | Visa, Mastercard, Apple Pay, Google Pay. Legacy methods stay visible in the table but are not offered as filters.                                                                                                                                                                                      |
| Created (From/To) | The viewer's **local calendar days**, both included; quick ranges Today, 7 days, 30 days, 90 days, This month. The browser converts them with its time zone to `createdFrom` (inclusive) and `createdTo` (exclusive, the start of the next day). At most 366 days.                                     |
| Chips, Clear      | Every active filter shows as a removable chip; "Clear filters" removes them all.                                                                                                                                                                                                                       |
| Footer            | "Showing 25 of 143 payments matching your filters" (the first page asks for `includeTotal=true`: exact up to 1,000, then "1,000+"); "Load more" continues with the same filters.                                                                                                                       |
| Export CSV        | Exports **exactly what the filters select**, every page, newest first, up to 5,000 rows. The dialog lists the filters before the download and warns when the result will be cut. Formula-injection escaping is unchanged.                                                                              |

Matches in the e-mail and description are highlighted. The highlight is built from React text nodes (never HTML), so markup in a description or in the search text is shown as characters.
Test and live data stay apart exactly as everywhere else (the header's mode decides, live needs approved KYC) and every query is scoped by the account of the session.
The query plan uses the existing `idx_payments_acct (account_id, mode, created_at)` index (the date range and the keyset cursor are index ranges); the text conditions are evaluated on that range, so no extra index was needed
(a test fails if a main-path query starts scanning the table). The search text is masked in request logs.

## Payouts: what they need

A payout moves money from the available balance to a bank account. Payout statuses are `pending` -> `in_transit` -> `paid` (or `failed`);
they are payout statuses only: a **payment** is never "pending" (see "Sessions vs payments").

| Requirement       | Test payout                                              | Live payout                                                                                                                                                |
| ----------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Available balance | yes (re-checked atomically with the insert)              | yes                                                                                                                                                        |
| Identity (KYC)    | no                                                       | approved (`live_mode_unavailable` 403 otherwise)                                                                                                           |
| Two-factor (MFA)  | no                                                       | enabled on the user (`forbidden` 403 otherwise)                                                                                                            |
| Password step-up  | no                                                       | confirmed in the last 10 minutes (`recent_auth_required` 403; the dashboard asks for the password and retries)                                             |
| Destination       | the simulated `Test bank •••• 6789`; no real money moves | the **approved** payout account in the payout currency (`conflict` 409 if there is none, `payout_account_not_approved` 409 if it is in review or rejected) |
| Timing            | pending < 20 s, in transit < 90 s, then paid             | pending 24 h, in transit, paid on the arrival date (T+2)                                                                                                   |

**Readiness.** `GET /api/payouts/readiness?mode=&currency=` reports the three non-balance requirements (`identity`, `two_step`, `bank_account`) so the
dashboard never has to learn by failing: in Live mode the Create payout dialog shows a checklist before the user types, every unmet line links to the page
that fixes it (identity -> `/onboarding`, two-factor -> `/settings?tab=security`, bank account -> `/settings?tab=payouts`), and the submit button stays
disabled, with the reason, until everything is met. In test mode nothing applies (`required: false`) and the dialog only says that test payouts go to a
simulated test bank. The endpoint is **advisory**: `POST /api/payouts` evaluates the very same predicates (`modules/payments/payout-requirements.ts`) and
remains the authority, so a stale answer can never let a payout through. The password step-up is deliberately not a requirement: it is asked inline.

**Payout accounts** (bank accounts) have a status and a currency slot:

| Status      | Meaning                                                                                                                                                                                           | Live payouts |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `in_review` | Added, waiting for the manual review. Accounts added in the verification wizard are approved with the business.                                                                                   | no           |
| `approved`  | Reviewed. `reviewed_at` / `reviewed_by` say when and by whom (`kyc` = covered by the identity review).                                                                                            | **yes**      |
| `rejected`  | Not accepted; the reason is shown to the owner. Frees the currency for a new account.                                                                                                             | no           |
| (removed)   | Soft delete (`deleted_at`). Frees the currency. A payout that was already requested is not affected: its funds left the ledger when it was created. New payouts check the status at request time. | no           |

- **One payout account per currency**: a currency can have at most one account that is `in_review` or `approved` (and not removed). The service says `payout_account_exists` (409);
  a partial UNIQUE index (`account_id, currency` where active) makes a race impossible.
- **Before identity approval** accounts are added in the verification wizard (`/api/kyc/bank-accounts`): they are created `in_review` and approved in the same transaction as the business (`approveKyc`).
  After approval that route refuses (`kyc_invalid_state`).
- **After approval** (Settings > Payouts) adding an account is a two-step confirmation: the bank form, then a 6-digit code e-mailed to the user **and** a code from their authenticator app, entered
  together; the account then waits `in_review`. Removing one needs the authenticator code and a recent password confirmation. See `security.md` §6.
- **Approval is performed by Cash.ew staff** through an internal tool that is not part of this repository yet. It is expected to call `approvePayoutAccount` / `rejectPayoutAccount`
  (`modules/payout-accounts/review.ts`: state-checked, transactional, audited, e-mails the owner). QA uses `POST /api/dev/payout-accounts/:id/approve|reject` (development only, the caller's own accounts).
- **Readiness** exposes the state: `bankAccount: { id, label, status, rejectionReason }`; the `bank_account` requirement is met only when `approved`. The dialog says "Your USD payout account is in
  review" (link: "View status") or shows the rejection reason (link: "Add payout account") instead of "Add a bank account".

## Before production

These are explicit gaps. Do not take live payments until each is addressed.

1. **Stripe account structure / compliance.** All merchants currently pay through **one** Stripe account (the platform's). Processing
   on behalf of many merchants normally requires **Stripe Connect** (connected accounts, onboarding/KYC by Stripe, platform fees) or
   Stripe's explicit approval of this model. Terms of service, restricted-business lists and dispute liability sit with the platform
   account. Resolve this with Stripe before enabling live mode.
2. **No real payout rail.** Live payouts are **ledger-only**: `POST /api/payouts` debits the ledger but no money moves to a bank.
   With Connect this becomes Stripe payouts to connected accounts; without it you need a bank/PSP integration and reconciliation.
3. **Reconciliation job** against Stripe (balance transactions, missed webhooks) and alerting on `payment.mismatch`, webhook 4xx/5xx.
4. **Disputes / chargebacks** (`charge.dispute.*`) are not handled.
5. Merchant-facing **webhook delivery** (`payment.succeeded`, …) is implemented, see [`webhooks.md`](webhooks.md); it runs from the API host, so consider a dedicated egress proxy and fixed egress IPs.
6. Hosted checkout is served by the same origin as the API in production (`WEB_DIST`); keep `/pay/*` as the only place with the
   relaxed CSP (see `security.md`).
