# ADR-0015 — Configurable fees per merchant, method, currency and installments

**Status:** Accepted

**Context.** The fee was a constant in the code (USD 2.9 % + 30¢, EUR 1.5 % + 25¢) charged to everybody. A payments business sells different prices to different merchants, and by method, currency and
number of installments. Staff need to change them without a deployment, the change has to be auditable, and what was charged on a past payment must never move.

**Decision.**

- **Rules as data.** A table `fee_rules` holds `(scope, method, currency, installments) → (percent_bps, fixed_amount)`. Scope is a merchant or the platform (`account_id NULL`). `*` means any method / any
  currency and `installments = 0` means any number. One rule per key (a unique index on `COALESCE(account_id,''), method, currency, installments`), so "set a rule" is an upsert and concurrent saves cannot
  create two. The method is not a database enum: adding a payment method needs no migration.
- **One rule, not a sum.** The server picks a single rule: a merchant rule beats a platform rule, then more specific beats less specific (installments, then method, then currency). The weights are powers of
  two in that order, which makes the comparison exactly lexicographic (a test checks every pair). Rules are never added together, so a rate can always be read off one line.
- **The arithmetic is shared and pure.** `computeFee` and `resolveRule` live in `@cashew/shared`; the server and the console's calculator use the same functions. Percentage first (half up, integers, basis points),
  then the fixed amount, capped at the amount. 5 % + $1.00 on $100.00 → $6.00. The server stays the source of truth: the console asks `GET /api/admin/fees/preview` instead of trusting its own copy.
- **Frozen on the payment.** `payments` stores the installments and the rate (`fee_percent_bps`, `fee_fixed`) next to `fee` and `net`. A rule change affects only later payments; history, ledger and reports do not move.
  The fee is resolved inside the transaction that books the payment, on both paths (sandbox payments and hosted checkout), so payment row and ledger always agree.
- **Safe defaults.** The migration seeds the two catch-all platform rules with the old constants, so behaviour is identical the moment it runs. They can be edited, not deleted; if no rule matches anyway, the
  built-in rate applies with a log warning: never a free payment by accident.
- **Who may change it.** `fees:read` for every staff role, `fees:manage` for `admin` only, plus step-up (a fresh authenticator code) on every write. Every change is audited with the staff id and the rate before and
  after. Limits are enforced three times (Zod contract, route, table `CHECK`s): percentage 0–50 %, fixed 0–1,000.00, installments 0–24.
- **Merchants see only their own price list**, read-only (`GET /api/account/pricing`, Settings → Pricing): no rule ids, no scope, nobody else's rates.
- **Installments.** No installment checkout exists yet, so every payment carries `1`. The dimension is built end to end now (rules, resolution, snapshot, console) so rates can be prepared and apply as soon as a
  payment carries installments.

**Consequences.** (+) prices change in minutes, per merchant, with a full trail; the same code computes, previews and tests; history is immutable. (−) a mistake in a rate costs real money from the next payment on
(mitigated by the calculator, limits and the before/after audit); there is no scheduling ("from tomorrow"), no per-rule history table beyond the audit trail, and no minimum fee or tiered volume pricing. Moving a
merchant's pricing to a signed contract/plan object, scheduled changes and volume tiers are follow-ups.
