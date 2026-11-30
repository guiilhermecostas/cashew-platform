# Pix withdrawals and PIX OUT

Decision record: [ADR-0034](adr/0034-pix-withdrawals-and-pix-out.md). Merchant documentation: the **PIX OUT** topic in Developers › Documentation (public at `/docs`), the AI kit (`llms.txt`).

## Two ways in, one function

| Way in                                         | Who asks                           | Destination                    | Protections on top of the common ones                                                          |
| ---------------------------------------------- | ---------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------- |
| Dashboard (`POST /api/payouts`, `rail: 'pix'`) | a signed-in person                 | a saved, **approved** Pix key  | session + CSRF, recent password, fresh single-use authenticator code, the key's waiting period |
| PIX OUT (`POST /v1/pix-payouts`)               | the merchant's server (secret key) | **any** Pix key in the request | both switches, the capability of the key, the waiting periods, `Idempotency-Key` required      |

Both call `createPixPayout` (`backend/src/modules/pix-out/create.ts`).

## The amount

`amount` = what the **recipient receives** (centavos). `fee` (flat, centavos) is added: `total = amount + fee` leaves the balance. `payouts.amount = total`, `payouts.net_amount = amount`.
No exchange (`fx_rate_ppm = 1_000_000`, `usdt_amount = 0`). The merchant's balance is `BRL`.

## The ledger and the state machine

- Requesting: one ledger entry `payout` of `-total`, in the same transaction as the row, under `SELECT … FOR UPDATE` of the account row.
- `pending` → `in_transit` → `paid` (end-to-end id) | `failed`; `pending` → `canceled` (merchant) | `failed` | `paid`.
- `failed` / `canceled`: ONE credit-back entry of `+total` (unique index), linked to the withdrawal.
- A held withdrawal (`needs_approval` and no `approved_at`) cannot leave `pending` except to `failed` / `canceled` (trigger).
- Test mode: simulated by the clock, a fake end-to-end id (`E00000000…`), no staff, no limits other than the balance.

## PIX OUT: the switches

1. **Staff** (`pix_out:manage`, administrators): `POST /api/admin/merchants/:id/pix-out/switch { enabled, totpCode }`. Audited (`admin.pix_out.enabled|disabled`), e-mail to the account's users.
2. **Owner** (Settings › Withdrawals › PIX OUT): `POST /api/pix-out/switch { enabled, totpCode }`: owner only, verified identity, two-factor on, recent password, fresh code. Audited (`pix_out.enabled|disabled`), e-mail.
3. **The key**: `POST /api/developers/keys { mode: 'live', pixOut: true, totpCode }`: owner only, while 1 and 2 are on. Never added to an existing key.
4. **Waiting period** (`payout_settings.pix_out_cooloff_hours`, 24 by default) after 2 and after 3.

Staff off → both cleared, the API refuses at once. Anything not satisfied → `403 pix_out_not_enabled`, nothing debited.

## Placeholders to replace in the staff console (Payout settings › Pix withdrawals)

fee R$ 3,00 · minimum R$ 10,00 · per withdrawal R$ 50.000,00 · per 24 h R$ 100.000,00 · 10 per hour · approval from R$ 10.000,00 · waiting period 24 h. A merchant may have its own (merchant page › PIX OUT).

## Audit events

`payout.created` (+`rail`, `netAmount`), `pix_out.requested`, `pix_out.refused` (code + key id), `pix_out.enabled|disabled`, `pix_out.switch_refused`, `admin.pix_out.enabled|disabled|code_failed`,
`admin.withdrawal.approved|started|paid|failed|address_revealed`, `admin.pix_settings.updated`, `admin.merchant.pix_terms_set`, `apikey.created` (`pixOut: true`). None carries a key.

## What cannot be verified without the partner

- Whether a key exists or belongs to the name we expect (we do not call the directory): the bank refuses a bad key; staff then fail the withdrawal and the amount returns.
- An automatic send: the partner documentation we have is pay-in only. The seam is `completePayout` / the state machine (`modules/payments/payouts.ts`).
- The real fee, limits and waiting periods (placeholders above).

## Tests

`backend/test/pix-payouts.test.ts` (dashboard rail, ledger, concurrency, limits, lifecycle, DB triggers), `pix-out-api.test.ts` (switches, capability, API, secrecy), `pix-key-accounts.test.ts` (keys),
`shared-pix-keys.test.ts`; frontend `features/pix-out`, `features/balances/balances.pix.test.tsx`, `developers/docs/content/pixout.test.ts`.
