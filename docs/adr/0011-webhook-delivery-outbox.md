# ADR-0011 — Merchant webhooks: transactional outbox, HMAC signature, pinned-IP egress

**Status:** Accepted

**Context.** Merchants could register webhook endpoints, but nothing was ever delivered or signed: they had to poll `GET /v1/payment-sessions/:id`.
Delivering webhooks means our servers make HTTP requests to URLs chosen by merchants (an SSRF surface), must not lose or invent events, and must
let the receiver prove that a request really came from Cash.ew.

**Decision.**

- **Outbox.** Events and one scheduled delivery per subscribed, enabled endpoint (same account and mode) are written in the **same database
  transaction** as the payment / refund / payout state change that causes them. A dispatcher claims due deliveries with an atomic
  `UPDATE … WHERE status = 'scheduled' AND next_attempt_at <= now … RETURNING`, so concurrent ticks or processes never send the same attempt.
  Delivery is at-least-once; receivers dedupe on the event id.
- **Signature.** `Cash.ew-Signature: t=<unix>,v1=<hex(HMAC-SHA256(secret, "<t>.<raw body>"))>`, one `v1` per active secret so secrets can be
  rolled with a 24 h overlap. Receivers verify against the raw bytes, compare in constant time and reject timestamps older than 5 minutes.
  The format is our own (`cwhs_` secrets, `Cash.ew-*` headers): the processor behind the API stays invisible (white-label).
- **Retries.** 8 attempts, backoff 1 min → 24 h with ±10 % jitter; 2xx only counts as delivered, redirects are never followed; 20 consecutive
  deliveries that failed for good disable the endpoint (visible in the dashboard, re-enable by hand).
- **Egress.** The URL is re-validated at send time, the name is resolved by us, every answer must be public, and the connection is made to the
  validated IP with SNI/Host of the original name (no second DNS lookup ⇒ no rebinding window). Only ports 443/8443, TLS ≥ 1.2, no redirects, response
  body capped and discarded. A development-only flag (`WEBHOOK_ALLOW_PRIVATE_TARGETS`) allows loopback targets and makes the **boot fail** in production.
- **Per-mode endpoints**, like API keys: test events go to test endpoints, live events to live endpoints.
- Alternatives rejected: sending inside the payment transaction (a slow receiver would hold the write lock and a rollback could not unsend);
  an external queue (not justified at this volume, and it would weaken the "same transaction" guarantee); re-signing by timestamp only (replayable).

**Consequences.** (+) no lost or phantom events, receivers can authenticate and de-duplicate, a hostile URL cannot reach our network, secrets can
be rotated without downtime. (−) delivery lives in the API process (claims are atomic on PostgreSQL, so several instances are safe; a dedicated worker is a later step); ordering is not guaranteed;
the dispatcher polls (5 s) rather than being pushed. Details: [`../webhooks.md`](../webhooks.md).
