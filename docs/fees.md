# Fees — configurable per merchant, method, currency and installments

What a merchant pays on a successful payment is **configured data**, not code. Staff set it in the staff console (`/admin`); the server applies it to every sale. Design and reasons:
[ADR-0015](adr/0015-configurable-fees.md). Contract: `shared/src/fees.ts` (the arithmetic and the "which rate applies" decision) and `shared/src/admin.ts` (the staff API). API:
[`api.md`](api.md#staff-console-apiadmin). Operator steps: [`admin.md`](admin.md).

## 1. The rule

A **rate** is a percentage plus a fixed amount.

```
fee = round_half_up(amount × percent) + fixed        (never more than the amount)
net = amount − fee
```

The percentage is taken from the amount **first** (rounded half up to a whole cent), then the fixed amount is added. Example, a merchant with **5 % + $1.00** selling **$100.00**:

| Step                  | Amount     |
| --------------------- | ---------- |
| Sale                  | $100.00    |
| 5 % of $100.00        | $5.00      |
| + fixed               | $1.00      |
| **Fee**               | **$6.00**  |
| **The merchant gets** | **$94.00** |

The same in EUR: 5 % + €1.00 on €100.00 → fee €6.00, net €94.00. Everything is integers in minor units (cents); the percentage is stored in **basis points** (1 bp = 0.01 %: 5 % = 500) and the fixed
amount in cents. Limits: percentage 0–50 %, fixed 0–1,000.00, installments 0–24. A fee is capped at the payment amount, so a very small payment ends at net 0, never negative.

More examples (default USD rate, 2.9 % + $0.30):

| Sale    | Percentage (half up) | + fixed | Fee            | Net    |
| ------- | -------------------- | ------- | -------------- | ------ |
| $100.00 | $2.90                | $0.30   | $3.20          | $96.80 |
| $0.50   | $0.0145 → $0.01      | $0.30   | $0.31          | $0.19  |
| $0.20   | $0.0058 → $0.01      | $0.30   | $0.20 (capped) | $0.00  |

## 2. Where a rate comes from: rules and precedence

A **rule** is `(scope, method, currency, installments) → (percent, fixed)`.

- **Scope:** one merchant, or the platform (the **defaults**, used for every merchant without a rule of its own).
- **Method:** `card`, `apple_pay`, `google_pay`, … or `*` (any method).
- **Currency:** `USD`, `EUR`, `BRL` or `*` (any currency). Pix exists only in `BRL` and BRL only has Pix, so a Pix rule is `pix / BRL / any`.
- **Installments:** a number from 1 to 24, or `0` = any number of installments. Every payment today is a single payment (`1`): no installment checkout exists yet. The dimension is supported end to end (rules,
  resolution, the number stored on each payment, the console), so rates per installment count can be set now and apply the moment a payment carries installments.

At most one rule exists per key. When a payment is created the server picks **one** rule among those that match it, in this order (a higher line always beats the lines below it):

1. a **merchant** rule beats a **platform** rule (even a much more specific platform rule);
2. inside the same scope, a rule that names the **installments** exactly beats "any installments";
3. then a rule that names the **method** beats `*`;
4. then a rule that names the **currency** beats `*`.

Rules are never added together: the chosen rule's percentage and fixed amount are the rate. If nothing matches (the defaults were removed from the database by hand; the console refuses this) the built-in
rate is used (**USD 2.9 % + $0.30, EUR 1.5 % + €0.25, BRL 1.99 % + R$0.00**: the BRL rate is a placeholder until staff set the real Pix price in Pricing) and a warning is logged: a payment is never free by accident.

Worked example. Platform defaults: `* / USD / any → 2.9 % + $0.30`. Merchant rules: `card / USD / any → 4 % + $0.00` and `card / USD / 3 → 6 % + $0.00`.

| Payment                   | Rule used                   | Rate          |
| ------------------------- | --------------------------- | ------------- |
| card, USD, single payment | merchant `card / USD / any` | 4 %           |
| card, USD, 3 installments | merchant `card / USD / 3`   | 6 %           |
| card, USD, 6 installments | merchant `card / USD / any` | 4 %           |
| Apple Pay, USD            | platform `* / USD / any`    | 2.9 % + $0.30 |
| card, EUR                 | platform `* / EUR / any`    | 1.5 % + €0.25 |

## 3. When a rate is applied (and frozen)

- The fee is looked up **inside the same database transaction** that books the payment, for both paths: payments created in the dashboard sandbox (`POST /api/payments/test`, the seed scripts) and hosted
  checkout (the gateway webhook, `modules/checkout`). The payment row, its `fee` / `net` and the two ledger entries (`+amount`, `−fee`) therefore always agree.
- The rate is **frozen on the payment**: `payments.installments`, `payments.fee_percent_bps`, `payments.fee_fixed`. Changing or removing a rule never rewrites a past payment, its ledger entries or any
  report. Payments from before this feature have no frozen rate (their `fee` column is the truth).
- A **failed** payment charges nothing and has no rate. A declined attempt that is paid on a second try is charged the rate in force at that moment.
- A replayed webhook never charges twice and never re-prices.
- **Refunds** keep the existing policy: the money returns, the fee does not. After a partial refund `net = amount − fee − refunded`.
- Balances, the dashboard overview, the KPI report, CSV exports and webhook payloads read `payments.fee` / `net` and the ledger, so they follow automatically.

## 4. Platform defaults

Migration `0003_fee_rules` seeds the two catch-all rules with the rates that used to be constants in the code, so nothing changed the moment it ran:

| Rule            | Rate          |
| --------------- | ------------- |
| `* / USD / any` | 2.9 % + $0.30 |
| `* / EUR / any` | 1.5 % + €0.25 |

These two can be **edited but not deleted** (they are what everything falls back to). Other platform rules (for example cheaper card payments in EUR) can be added and removed.

## 5. Configuring it (staff console)

- **Fees** page (Administration): the platform defaults. **Merchants → a merchant → Pricing:** that merchant's own rates, the rates that apply to it (each row says **Custom** or **Default**) and a calculator.
- Everyone with the `fees:read` permission (all roles) can read; only `admin` (`fees:manage`) can add, change or remove a rate. Each change needs a fresh authenticator code (step-up), is audited
  (`admin.fees.rule_set`, `admin.fees.rule_deleted`: staff id, the key and the rate **before and after**; never an e-mail address) and applies to payments created **after** the change.
- Typing: the percentage in percent with up to two decimals (`2.9`, `2,9` and `5` work), the fixed amount in the main unit of the currency (`0.30`). The form shows what it refuses.
- **Fee calculator:** type an amount, method, currency and installments to see the fee and the net the merchant would get right now. It asks the server (`GET /api/admin/fees/preview`), which uses the very
  code a real payment uses, and explains the arithmetic. Nothing is saved.

Merchants see their **own** rates, read-only, in **Settings → Pricing** (`GET /api/account/pricing`): method, installments and the rate in words. They never see anyone else's, a rule id, or whether a rate
is custom or default.

## 6. Data

`fee_rules(id, account_id NULL = platform, method, currency, installments, percent_bps, fixed_amount, created_at, updated_at, updated_by)`. Unique per
`(COALESCE(account_id,''), method, currency, installments)`; checks mirror the API limits; deleting an account deletes its rules. Row Level Security deny-all, the application role may select, insert, update
and delete. Applying it to a database: [`../database/README.md`](../database/README.md) (migration `0003_fee_rules`).
