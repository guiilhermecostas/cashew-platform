# ADR-0032 — Pix (Brazil) and the Brazilian real: a push payment behind a partner that signs nothing

**Status:** Accepted

**Context.** Pix is how people pay in Brazil: the customer scans a QR code or pastes a "copia e cola" code in their bank app and the money moves in seconds, at any hour. We reach Pix through a
payment partner (the "Pix partner") whose API creates, reads and refunds a payment and reports changes to a URL we give with each payment. Its documentation shows no webhook signature and no test
environment, charges in BRL without any tax on top, and can only refund the whole amount. A Pix payment can also be taken back by the customer's bank through the **MED** (Mecanismo Especial de
Devolução), which behaves like a chargeback. Merchants must be able to integrate and test without a bank, and nothing about the partner may appear on a merchant-facing surface or in a log (white-label).

**Decision.**

- **A new currency and a new method, tied together.** `BRL` joins `USD` and `EUR` in every currency list and `CHECK` (migration `0020`). Pix is the **only** way to be paid in BRL and BRL is the **only** currency
  Pix has: `pix_currency_must_be_brl` (Pix in another currency), `brl_requires_pix` (BRL with another method). Cards are not offered in BRL. The fee rule is keyed `pix` / `BRL`, with a built-in placeholder
  (`FALLBACK_FEE_RATES.BRL`) until staff set the price.
- **Money.** The merchant's `amount` is what the customer pays and what is credited; there is no tax added. The fee is calculated on it, as for cards. A BRL balance is withdrawable **like EUR**: staff set the BRL
  minimum and the BRL → USD rate (`payout_settings.min_brl`, `brl_usd_rate_ppm`); with no rate a BRL withdrawal is refused (`fx_rate_unavailable`), never guessed.
- **Pending is not a payment** ([ADR-0010](0010-sessions-vs-payments.md)). While nobody has paid, the session is `open` and the merchant-facing `pix` object says `pending`. The `payments` row exists only once money
  moved. Charges live in `pix_charges`. `pending` and `expired` charges are **display only**: the dashboard's Pix list shows every state (`GET /api/pix-charges`, filter by state), while balances, KPIs, approval
  rates and webhooks count only what moved money. The ordinary payment list carries the Pix payments with their `pixStatus`.
- **States.** `pending` → `paid` | `expired`; `paid` → `refund_requested` → `refunded`; `paid` → `med`. A cancelled or refused charge is shown as `expired` (`failureCode` `pix_canceled`).
- **The webhook is only a trigger, and the address carries a token.** The partner documents no signature, so a webhook body proves nothing. The postback URL is `/webhooks/pix/<charge id>.<token>` where the token is an
  HMAC only this server can make (a key derived from the server's secret for this one purpose, compared in constant time). The call only says WHICH charge to look at: we then ask the partner with our credentials and book
  **only** from that answer. If the partner reports a different amount, nothing is booked and the charge is flagged `amount_mismatch`. A sweeper checks charges that never got a webhook (every 15 s for the first 5 minutes,
  then every 60 s) and expires them 10 minutes after `expiresAt`. Nothing is registered in the partner's dashboard.
- **Refunds through the API, whole amount, asynchronous.** `POST /v1/payment-sessions/:id/refunds` on a Pix payment asks the partner to refund everything; the answer is `pending`, the charge is `refund_requested`, and the
  refund entry is booked only when the partner's lookup says `refunded`. A partial amount is refused. A refund that fails at the partner puts the charge back to `paid` with the flag `refund_failed`.
- **MED → chargeback.** A partner status of dispute / chargeback request / chargeback makes the charge `med` and opens a chargeback of source `provider` ([ADR-0029](0029-chargebacks.md)): the amount is debited at once,
  the merchant answers in Chargebacks, staff record the decision. The payment keeps `succeeded` (a chargeback is a record of its own). No merchant webhook exists for it yet.
- **Test mode is a simulator inside our API** (provider `sandbox`): no network, no bank. Fixed CPFs give each outcome (paid, expires, paid then MED, unavailable); any other valid CPF/CNPJ is paid after about 5 s. **Live
  without credentials answers `503 payments_unavailable` and never falls back to the simulator.**
- **Credentials** live in `acquirer_credentials` (provider `pix`, mode `live` only) and are managed in the console exactly like the others ([ADR-0019](0019-acquirer-credentials.md), [ADR-0022](0022-mbway.md)): administrators,
  a fresh single-use authenticator code, the word `LIVE`, a check with the partner before saving (it creates nothing), AES-GCM at rest, masked hints, audit and an e-mail to all administrators. The partner may require its
  callers' IP addresses to be released: that is an operational step on the partner's side.
- **Privacy.** The payer's name, CPF/CNPJ and e-mail are sent to the partner and never stored, logged or audited. The "copia e cola" code and the QR image are kept only while the charge is `pending`. A keyed HMAC of the
  document powers the limits (10 codes per hour per document, 5 per link, plus a per-IP limit). Blocked merchants cannot offer Pix.
- **White-label, strictly.** The partner's name is not written in the API, the checkout, the dashboard, the documentation, the errors or any log, and the provider key is the neutral `pix`. The one place its address
  exists is the HTTP client. The staff console says "Pix · Brazil". A test scans the documentation content and the merchant surfaces.
- **Documentation is organised by what the reader wants to accept** (a chooser "What do you want to accept?", a guide per method, one API reference) and is found by the search by method, country, currency and
  error code. See [pix.md](../pix.md) and the developers' documentation (`/docs`).

**Consequences.** (+) merchants can test the whole flow in minutes; a lost, forged or replayed webhook cannot create money; the partner can be swapped behind `PixGateway`; Pix reuses the booking, ledger, refund and
chargeback code that cards use. (−) the request and response fields of the partner are our reading of its public examples (verified against a fake of its API, not against production): the first live payment of a
small amount is the real check; the partner's status names for the MED are our reading; a sweeper has to run on at least one instance (it is safe on several: claims are atomic); the BRL fee and the BRL withdrawal
terms start as placeholders and must be set by staff before live use.

**Alternatives considered.** Making `pending` a payment status (rejected: reverses ADR-0010 and distorts every KPI); trusting the webhook body (rejected: unsigned); a per-merchant postback secret (rejected: the
per-charge HMAC needs no storage and no registration); card payments in BRL (out of scope: no card acquirer in Brazil).

**Tests.** Backend `backend/test/pix*.test.ts` (simulator, limits, booking, partner client and webhook against a fake, refunds, MED, credentials card, the white-label scan); frontend
`features/checkout/pix*.test.tsx`, `features/admin/pix*.test.tsx`, `features/payments` (Pix list), `features/developers/docs/*` (nav, chooser, search, pt-BR parity, AI kit), `test/whitelabel.test.tsx`.
