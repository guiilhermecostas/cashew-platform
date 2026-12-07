# Pix (Brazil, BRL)

The customer scans a QR code or pastes a "copia e cola" code in their bank app and the money arrives in seconds. Decision record: [ADR-0032](adr/0032-pix-brl.md).
Merchant documentation (what merchants read): the **Pix (Brazil)** topic in Developers › Documentation (also public, at `/docs`), and the chooser **What do you want to accept?**.

## Flow

1. The merchant creates a session in `BRL`, either with `paymentMethod: "pix"` and `customer` (`name`, `taxId` = CPF or CNPJ, optional `phone`) plus an e-mail (`customerEmail` or `customer.email`),
   or with `paymentMethods: ["pix"]` (or just `currency: "brl"`) and lets the hosted page ask. (`POST /v1/payment-sessions`, or the dashboard's Create payment dialog.)
2. With `paymentMethod: "pix"` the code is generated at once and comes back in `pix.copyPaste`. On the hosted page (`/pay/:id`) the customer types name, CPF/CNPJ (and e-mail when the link has none) and presses
   **Pay R$… with Pix** → `POST /api/checkout/:id/pix`; the page shows the QR code, the copy button and a countdown, and polls `GET /api/checkout/:id/status`.
3. We ask the partner (live) or the simulator (test) for a charge. The session stays `open`; the charge is `pending`.
4. The outcome arrives by the partner's webhook (live) or the simulator (test); either way the **lookup** decides, and a sweeper keeps asking until the charge is final. `paid` books the payment
   (`amount` = what the customer paid, no tax), `expired` closes the charge without creating a payment. Merchant webhooks: `payment.succeeded` (paid) and `payment.refunded` (refund confirmed), as for cards.

## States of a charge

| `pix.status`       | Payment (`status`)                 | What it means                                                       | Money                                                                                                  |
| ------------------ | ---------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `pending`          | none (session `open`)              | The code was generated and nobody has paid                          | none; **display only**, never in balances, KPIs or the approval rate                                   |
| `paid`             | `succeeded`                        | The partner confirmed the payment                                   | `+amount`, `−fee` in the ledger, available after the settlement delay                                  |
| `refund_requested` | `succeeded`                        | A full refund was asked for; the bank is processing it              | unchanged until it is confirmed                                                                        |
| `refunded`         | `refunded`                         | The refund was confirmed                                            | refund entry (`−amount`); the fee is not returned                                                      |
| `med`              | `succeeded` (a chargeback exists)  | The customer's bank took it back through the MED                    | a chargeback opens (provider source): the amount is debited at once ([chargebacks.md](chargebacks.md)) |
| `expired`          | none (session `open` or `expired`) | It can no longer be paid: time ran out, or the partner cancelled it | none                                                                                                   |

`failureCode` of an unpaid charge: `pix_expired` or `pix_canceled`. A cancelled or refused charge is shown as `expired`. `refunded_error` at the partner (a refund that did not happen) puts the charge
back to `paid` and raises the flag `refund_failed`.

How the partner's statuses map: `approved` → `paid`; `pending`, `in_process`, `in_review`, `review_question` → still `pending`; `refunded_requested` → `refund_requested`; `refunded` → `refunded`;
`charge_back_requested`, `in_dispute`, `charge_back` → `med`; `refused`, `canceled`, `canceled_antifraud`, `expired` → `expired`; `partial_refunded` → the flag `provider_reversal` (nothing is booked);
`gateway_error`, `system_error` and anything unknown → asked again later.

## Amounts

BRL, in centavos. **There is no tax on top**: the customer pays `amount`, the merchant is credited `amount`, and the fee is calculated on it (rule `pix` / `BRL` in Pricing; until staff set one, the built-in
placeholder `FALLBACK_FEE_RATES.BRL` applies). A BRL balance is withdrawable like EUR: staff set the **BRL minimum** and the **BRL → USD rate** in Payout settings (no rate = `fx_rate_unavailable`).
Pix is the only way to be paid in BRL and BRL is the only currency Pix has (`pix_currency_must_be_brl`, `brl_requires_pix`).

## Test mode (simulator)

| CPF                         | Outcome                                                           | When                     |
| --------------------------- | ----------------------------------------------------------------- | ------------------------ |
| `52998224725`               | paid                                                              | about 5 s                |
| `11144477735`               | nobody pays: the charge expires                                   | after 120 s              |
| `39053344705`               | paid, then the MED opens and a chargeback is created              | paid at 5 s, MED at 20 s |
| `16899535009`               | Pix unavailable → `503 processor_unavailable`, nothing is created | immediately              |
| any other valid CPF or CNPJ | paid                                                              | about 5 s                |

A refund of a simulated payment is confirmed about 3 s after it is requested. Test mode never calls the partner. Live mode never uses the simulator. The CPF/CNPJ rules are in `shared/src/pix.ts`
(check digits; CNPJ accepts the alphanumeric format).

## Credentials (live)

`/admin` › Acquirer › **Pix · Brazil** (administrators). Enter the platform credential (`Authorization`) and the store code (`Store-Code`), the word `LIVE` and a fresh authenticator code. "Check only"
verifies with the partner and saves nothing. **There is nothing to register in the partner's dashboard**: the address that reports a charge is generated for each charge
(`https://<your-domain>/webhooks/pix/<charge id>.<token>`). The partner documents no signature, so the token (an HMAC only this server can make) is what tells a call meant for us from noise, and
even a valid call only makes us **ask the partner** about that one charge. Removing the credentials makes live Pix answer `503 payments_unavailable`; charges already started are checked again once
credentials exist.

The partner may only accept requests from allowed IP addresses: the **outbound IP addresses of the server** must be released on the partner's side. A `401` from the partner (wrong credentials or an IP not
released) makes live Pix answer `503 processor_unavailable` and writes a neutral log line (below).

## Operations

- Safety net for a lost postback: a PAID live charge is normally looked at when its postback arrives (that is how a later refund or MED is learned). If that postback never comes, the sweeper asks the partner about it every 12 hours for 90 days after the payment (`PAID_RECHECK_MS`, `PAID_RECHECK_WINDOW_MS` in `checkout/pix.ts`; `updated_at` is the time of the last look, index `idx_pix_charges_paid`), so a MED or refund is found within half a day. A partner that cannot answer is not asked again before the next window.
- Sweeper: charges waiting for a payment are checked every 15 s for the first 5 minutes, then every 60 s; a charge that never answers is expired 10 minutes after `expiresAt`. Log lines (neutral, no partner name):
  `pix: could not start the charge`, `pix: lookup failed, will retry`, `pix: refund failed`, `pix webhook processed`, `pix webhook rejected`, `… processing failed: the sweeper will check it`.
- Flags to review in the staff console / database: `amount_mismatch` (the partner reported another amount: the charge is **not** booked), `provider_reversal` (a partial refund or another change outside
  our rules), `refund_failed`. No money is changed automatically.
- The code (`copy_paste`) and the QR image are kept only while the charge is `pending`; they are removed afterwards.
- Privacy: the payer's name, CPF/CNPJ and e-mail go to the partner and are never stored, logged or audited; only an HMAC of the document is kept, to limit how often it can ask for a code
  (10 per hour per document, 5 per hour per link, plus a per-IP limit on the endpoint). Blocked merchants cannot offer Pix.
- White-label: nothing a merchant sees (API, checkout, dashboard, documentation, errors) or any log names the partner; the provider key is the neutral `pix`. A test scans the documentation content.

## Errors (merchant API)

`pix_currency_must_be_brl`, `brl_requires_pix`, `pix_tax_id_invalid`, `pix_phone_invalid` (400), `validation_error` (400: missing name or e-mail, a partial refund…), `payments_unavailable` (503, live without
credentials), `processor_unavailable` (503, partner unreachable or simulated), `rate_limited` (429), `payment_not_refundable` (409).

## Dashboard

Payments › filter **Pix**: the Pix list shows every charge in its state (`Pendente`, `Pago`, `Estornado`, `MED`, `Expirado` in Portuguese), with filters by state and date; pending and expired charges are
display only. The ordinary payment list shows the Pix payments that moved money, with their `pixStatus`. BRL appears as a currency in the overview, balances, KPIs and withdrawals.

## Documentation (developers)

`frontend/src/features/developers/docs/content/pix.ts` (topic), `cards.ts`, `choose.ts` (the chooser: one list read by the screen, the search and the AI kit), examples in `examples.ts` (`REQ.pix*`, `RES.pix*`),
the request builder `create-pix` in `builders.ts`. Public copy at `/docs`. Tests: `docs.test.tsx`, `docs.i18n.test.tsx`, `content/content.test.ts`, `content/llm.test.ts`, `docs/chooser.test.tsx`, `test/whitelabel.test.tsx`.

## Tests

Backend and frontend suites for Pix are listed in [ADR-0032](adr/0032-pix-brl.md#consequences) and next to the code (`backend/test/pix*.test.ts`, `features/checkout/pix*.test.tsx`, `features/admin/pix*.test.tsx`).

**Minimum and optional fields (live).** The partner takes charges from R$ 5,00 (`PIX_LIMITS.minAmount`, 500 centavos): a smaller one is refused with `400` ("The minimum Pix payment is R$5.00.") before the partner is called. The payer's phone and
IPv4 address are optional extras: when the partner refuses either of them, the charge is sent once more without them. A partner that insists on a phone or an address the payer never gave (the API never asked for either) gets, on a second request, the store owner's own Brazilian mobile number and the address the request itself came from (an API call: the store's server) in the gaps; only the gaps, never over what the payer gave. If it still refuses, those two replace what the payer gave, and last a request with neither. An owner number that is not a Brazilian mobile cannot stand in, and the refusal names `customer.phone` as before. At most four requests, and a refusal never creates a charge. The partner's field names (never its words) are written to the log as `pix:http_422:<fields>`.

**The shape of a lookup answer (seen in production, 2026-12-07).** The partner answers `GET /api/v1/payment/{code}` as `{ "data": { ...the payment... } }`, not as its documentation shows. The client reads the payment from `data` when the top level has no `payment_status` of its own (`answerOf`); the bare shape is read too. An answer that is still not understood keeps the charge waiting and writes ONE warning per charge (`pix: the partner answer was not understood`) with the status word, whether the amount is whole, the names of the top-level fields and, when it was wrapped, the names inside `data` (`why=status=none amount=none keys=data data_keys=...`): names only, nothing the payer typed. Before this, every approved sale read as "not understood", stayed waiting and was closed as expired after the code's day.
