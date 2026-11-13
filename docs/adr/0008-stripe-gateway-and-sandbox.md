# ADR-0008 — Stripe behind a gateway interface, with a built-in sandbox

**Status:** Accepted

**Context.** Cash.ew must take real card payments (USD / EUR) without ever handling card data, keep test and live strictly apart, and
stay demonstrable locally without a Stripe account. Several entry points change payment state (webhook, sandbox, expiry, refunds) and
must not diverge.

**Decision.**

- Card capture is **Stripe's Payment Element** on a hosted page; the API only creates **PaymentIntents** (`payment_method_types:
['card']`) with the platform's keys from the environment. No card data, no card fields; PaymentIntent id + card network are all we keep.
- `PaymentGateway` (`createIntent`, `retrieveClientSecret`, `cancel`, `refund`, `verifyWebhook`) isolates Stripe. `StripeGateway`
  takes an injectable client factory (tests use a fake; webhook signature checks stay real). `GatewayRegistry.forMode(mode)`:
  test → Stripe test keys, else the **sandbox** gateway (no network); live → Stripe live keys, else `503 gateway_not_configured` —
  **never** the sandbox. Stripe variables are prefix-checked at boot so a live key can never sit in a test variable (or the reverse).
  The SDK keeps its default API version.
- **The webhook is the source of truth.** One set of idempotent, transactional functions (`applyPaymentSucceeded/Failed/Refund`)
  verifies amount, currency and mode against our record and is used by the webhook, the sandbox confirmation and refunds. Webhook
  events are deduplicated in `provider_events` in the same transaction as the state change.
- Merchants authenticate machine calls with **secret API keys** on `/v1` (outside `/api`: no cookies/CSRF), with an `Idempotency-Key`
  table, per-key rate limits and a single `invalid_api_key` answer.
- The hosted page needs Stripe's scripts and frames, so **only `/pay/*` HTML** gets a relaxed CSP; the rest stays strict.
- Client secrets are fetched from Stripe on demand and never stored (not even in idempotency replays). Refunds are recorded by
  "total refunded so far" so the API response and `charge.refunded` can be processed in any order.

**Consequences.** (+) card data stays out of scope (SAQ-A), test/live cannot mix, the whole flow runs locally via the sandbox, one
code path for every state change. (−) one Stripe account serves all merchants: **Stripe Connect** (or Stripe's approval) is required
before production; live payouts remain ledger-only; no reconciliation job, disputes or merchant webhook delivery yet; a client secret
costs a Stripe call per page load.
