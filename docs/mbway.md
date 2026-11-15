# MB WAY (Portugal, EUR)

The customer enters their Portuguese mobile number, approves in the MB WAY app, and the payment succeeds. Decision record: [ADR-0022](adr/0022-mbway.md).
Merchant documentation (what merchants read): the **MB WAY** topic in Developers › Documentation.

## Flow

1. The merchant creates a session with `paymentMethod: "mbway"` (or `paymentMethods: ["card","mbway"]`), `currency: "EUR"`, and the customer's `name`, `phone`, `taxId` (NIF) in `customer` when only MB WAY is offered.
   (`POST /v1/payment-sessions`, or the dashboard's Create payment dialog.)
2. The customer opens the hosted page (`/pay/:id`), types phone and NIF, and presses **Pay with MB WAY** → `POST /api/checkout/:id/mbway`.
3. We ask the partner (live) or the simulator (test) to charge the customer. The session stays `open`; the page shows "Approve in the MB WAY app" and polls `GET /api/checkout/:id/status`.
4. The outcome arrives by the partner's webhook (live) or the simulator (test); either way the **lookup** decides. `succeeded` books the payment (`amount` = base, `vatAmount`, `customerTotal`),
   `failed` / `expired` creates a failed payment with `failureCode` `mbway_declined | mbway_rejected | mbway_expired`. Merchant webhooks (`payment.succeeded` / `payment.failed`) fire as for cards.

## Amounts

`amount` is the base; the customer pays `amount + 23% VAT` (half a cent up). Example: `10000` → VAT `2300` → customer pays `12300`. The fee is calculated on `10000`.
The payment carries `vatAmount` and `customerTotal`; the session's `mbway` object carries `{ status, phone (masked), amount, vat: {rate, amount}, totalAmount, expiresAt, failureCode }`.

## Test mode (simulator)

| Phone                  | Outcome                                          | When        |
| ---------------------- | ------------------------------------------------ | ----------- |
| `910000001`            | approved → `succeeded`                           | about 5 s   |
| `910000002`            | declined → `failed`, `mbway_declined`            | about 3 s   |
| `910000003`            | nobody answers → `failed`, `mbway_expired`       | after 120 s |
| `910000004`            | MB WAY unavailable → `503 processor_unavailable` | immediately |
| `910000005`            | bank rejects → `failed`, `mbway_rejected`        | about 3 s   |
| any other valid mobile | approved                                         | about 5 s   |

The NIF must be valid (modulo 11): `123456789` is accepted. Test mode never calls the partner. Live mode never uses the simulator.

## Credentials (live)

`/admin` › Acquirer › **EaglePay · MB WAY** (administrators). Enter Client ID, public key and secret key, the word `LIVE` and a fresh authenticator code. "Check only" verifies with the
partner (`GET /api/v1/balance`) and saves nothing. Then register `https://<your-domain>/webhooks/eaglepay` in the partner's dashboard (Integrations › Webhooks), signed with the same secret key.
Removing the credentials makes live MB WAY answer `503 payments_unavailable`; charges already started are checked again once credentials exist.

## Operations

- Sweeper: every 15 s it checks charges whose time has come and expires the ones past `expiresAt` + 10 min. Log lines: `mbway webhook processed`, `mbway webhook rejected`, `… processing failed: the sweeper will check it`.
- Flags to review in the staff console / database: `amount_mismatch` (partner reported another amount), `provider_reversal` (partner refunded or charged back). No money is changed automatically.
- Not refundable through the API (`409 payment_not_refundable`); refund with the partner by hand and record it.
- Privacy: no NIF, no name stored; phone masked + HMAC hash. Logs never contain them.

## Errors (merchant API)

`mbway_phone_invalid`, `mbway_tax_id_invalid`, `mbway_currency_must_be_eur` (400), `payments_unavailable` (503, live without credentials), `processor_unavailable` (503, partner unreachable or
simulated `910000004`), `rate_limited` (429, too many attempts for the phone or the link), `payment_not_refundable` (409).

## Tests

`backend/test/mbway-shared.test.ts`, `mbway.test.ts` (simulator, limits, booking), `mbway-provider.test.ts` (partner client, webhook, sweeper, against `fake-eaglepay.ts`),
`mbway-acquirer.test.ts` (credentials card); frontend `features/checkout/mbway.test.tsx`, `features/admin/mbwayAcquirer.test.tsx`.
