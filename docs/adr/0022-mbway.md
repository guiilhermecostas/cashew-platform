# ADR-0022 — MB WAY (Portugal, EUR): a push payment behind a partner, with a built-in test environment

**Status:** Accepted

**Context.** MB WAY is not a card: the customer types their phone number and approves the payment in the MB WAY app, usually within seconds, sometimes
minutes, sometimes never. We reach MB WAY through a payment partner (EaglePay) that charges Portuguese VAT on top, has no test environment, and tells us
about the outcome by webhook. Merchants must be able to integrate and test without a real phone, and nothing about the partner may appear on a
merchant-facing surface (white-label).

**Decision.**

- **Money.** The merchant's `amount` is the BASE amount. VAT of 23% is added on top and paid by the customer (`mbwayVat`, integer maths, half a cent up,
  in `shared/src/mbway.ts`). The merchant is credited the base amount and our fee is calculated on it. `payments.vat_amount` and `payments.customer_total`
  record what the customer paid (constraint `customer_total = amount + vat_amount`). MB WAY is EUR only (`mbway_currency_must_be_eur`).
- **Pending is not a payment** ([ADR-0010](0010-sessions-vs-payments.md)). While the customer has not answered, the session stays `open` and the
  merchant-facing `mbway` object says `awaiting_approval`. The `payments` row is created only with an outcome. Attempts live in `mbway_charges`.
- **The webhook is only a trigger.** The partner's signed webhook (`POST /webhooks/eaglepay`, HMAC-SHA256 over `timestamp.rawBody`, 5-minute tolerance,
  constant-time compare) tells us WHICH charge to look at; we then call the partner's lookup with the secret key and book only from that answer. If the
  looked-up amount is neither the base nor the total, the attempt fails and the session is flagged `amount_mismatch` (never booked as a success).
  A provider `refunded` / `chargeback` raises a `provider_reversal` flag: no money moves silently. A sweeper (every 15 s) checks charges that never got a
  webhook (every 20 s for the first 5 minutes, then every 60 s) and expires them after `expiresAt` plus a 10-minute grace.
- **Test mode is a simulator inside our API** (provider `sandbox`): no network, no phone. Fixed numbers give each outcome (`910000001` approves after
  about 5 s, `910000002` declines, `910000003` never answers, `910000004` is "unavailable", `910000005` is rejected by the bank); any other valid
  Portuguese mobile approves. **Live without credentials answers `503 payments_unavailable` and never falls back to the simulator.**
- **Credentials** live in `acquirer_credentials` (provider `eaglepay`, mode `live` only) and are managed in the console exactly like the Stripe keys
  ([ADR-0019](0019-acquirer-credentials.md)): administrators, a fresh single-use authenticator code, the word `LIVE`, verification with the partner before
  saving, AES-GCM at rest, masked hints, audit and an e-mail to all administrators.
- **Privacy.** The NIF and the customer's name are sent to the partner and never stored. The phone is stored masked (`+351 91•••••01`) plus an HMAC hash that
  powers the limits: 3 attempts per phone and 5 per payment link per hour, plus a per-IP limit on the endpoint. Blocked merchants cannot offer MB WAY.
- **No refunds through the API** (`payment_not_refundable`, 409): MB WAY refunds are handled by hand with the partner.
- **White-label.** The merchant API, checkout, dashboard and documentation say "MB WAY" only. The partner's name appears in the staff console and in
  internal documents. A test forbids it on merchant surfaces.
- Migration `0010_mbway` adds `mbway_charges`, `checkout_sessions.payment_methods`, `payments.vat_amount` / `customer_total` and allows the provider
  `eaglepay`. Fee rules are keyed by method and currency: `mbway` / EUR uses the platform catch-all unless a rule is set for it.

**Consequences.** (+) merchants can test the whole flow in minutes; a lost, forged or replayed webhook cannot create money; the partner can be swapped
behind `MbwayGateway`. (−) the VAT split is our reading of the partner's behaviour (verified against a fake of its API, not against production); a
sweeper has to run on at least one instance (it is safe to run on several: claims are atomic).
