# ADR-0010 — Checkout sessions are not payments (no "pending" payment)

**Status:** Accepted

**Context.** A card is either charged or it is not: a payment has an outcome, approved or rejected. The first card integration stored a
hosted-checkout link as a `payments` row with status `pending`, which put "payments" in the dashboard (list, Home tile, overview, filters)
that no card had ever touched, and let an unpaid link end up as a `failed` payment ("expired", "canceled") although nobody was ever charged.

**Decision.**

- A **payment** exists only once a card was charged and has an outcome: `succeeded` or `failed`; `refunded` is only a later state of a succeeded
  payment. `pending` is removed from `PAYMENT_STATUSES`, the `payments.status` CHECK, the API, the dashboard filters, badges, drawer and Home.
- A hosted-checkout link nobody has paid is a **checkout session**: its own table `checkout_sessions` (`open | completed | expired`) holds what
  used to be the pending row (amount, currency, mode, account, description, customer e-mail, metadata, return URL, provider and provider
  reference, expiry). Amount and currency are fixed there at creation; nothing the client sends later can change them.
- The `payments` row is created inside the same transaction as the ledger entries, when the first attempt has an outcome (webhook, sandbox
  confirmation), and it **reuses the session's id**, so refunds, dashboard URLs, webhooks and the public API keep one stable id. A declined
  attempt creates a `failed` payment; a later successful attempt on the same session flips that row `failed → succeeded` (fee, net and both
  ledger entries written atomically; a success is never downgraded; replays are no-ops).
- A session that expires (24 h) or is cancelled by the provider before any charge becomes `expired` and creates **no** payment. If a
  payment already exists it keeps its status. A success reported by the provider for an expired session is still booked (money moved).
- The merchant-facing `PaymentSession.status` is the payment's status when one exists (`succeeded | failed | refunded`), otherwise `open` or
  `expired` (the link has no `pending` state either).
- Unrelated and unchanged: the **balance** "pending" (funds captured but not yet settled), payout statuses, KYC `pending_review`.
- Migration `0005` creates `checkout_sessions`, moves every gateway-backed row into it (unpaid → `open`; `failed` with code `expired` /
  `canceled` → `expired`; others → `completed`) and rebuilds `payments` (create-new / copy / drop / rename, `defer_foreign_keys`) without
  pending rows and without the session columns. Nothing references `payments(id)` through a foreign key (the ledger's `ref_id` is plain text).

**Consequences.** (+) the dashboard only ever shows real payments; a link cannot be mistaken for money; session lifecycle and payment
lifecycle are independent and each has a small state machine; expiry no longer fabricates failed payments. (−) one more table and a join
(`SELECT_SESSION` in `modules/checkout/service.ts`); a merchant cannot yet see its open links in the dashboard (they are only visible through
`GET /v1/payment-sessions?status=open`): an "Open checkout links" view is a possible follow-up.
