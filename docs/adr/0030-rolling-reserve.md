# ADR-0030 — Rolling reserve ("retenção por venda")

**Status:** Accepted

**Context.** Some merchants have few chargebacks but for large amounts. Besides the standard fee, the platform needs to hold back part of each sale of such a merchant, to bear
their losses correctly, without changing the fee model or the settlement for everybody else. The owner wants: **0 % for everybody by default**, configurable per merchant in the staff
console, calculated on the **ticket** (US$100 at 10 % retains US$10 after the standard fees), visible to staff sale by sale (which sale, when, which merchant), visible to the merchant
only as a **total per currency**, releasable by hand by staff with an authenticator code, usable to cover chargebacks, released within **90 days**, and **blocked permanently** when fraud
is found. The Terms of Service say so.

**Decision.**

- **Terms per merchant** (`accounts.reserve_bps`, default 0; `reserve_hold_days`, default and maximum 90): the percentage of the ticket (basis points, 0–100 %) and how long it is held.
  Set by staff (`reserves:manage` + the step-up); the change applies to **future** sales only. Each reserve freezes the percentage and days of its own sale.
- **A reserve is its own record, one per live sale** (`reserves`, UNIQUE `payment_id`), written in the same transaction that books the sale, right after the standard fee: the amount is
  `round(ticket × percent)`, **capped at what the fee leaves** (never negative net). Test-mode sales hold nothing. The ledger gets a `reserve` debit dated like the sale's own entries, so the
  money never counts as available; a balance is still derived from the ledger. The merchant's **total held** is `SUM(amount − released)` per currency.
- **Release is a credit** (`reserve_release`, any number per reserve, never more than was held): **on schedule** (a sweeper every five minutes, after the hold days, never while the sale has an open
  chargeback), **by staff** (one reserve in whole or in part, or everything held for a merchant; a **fresh single-use authenticator code** in the request, spent in the same transaction), when the
  sale is **refunded in full** (the sale is void), and to **cover a lost chargeback**: the chargeback keeps its debit and the reserve gives back, oldest first, up to the chargeback's amount and no
  more than held (a won chargeback touches nothing).
- **Permanent lock for fraud.** Staff (`reserves:manage`, the typed word `LOCK`, a reason, a fresh code) lock a merchant's reserve: nothing is released any more, by the schedule, by staff, by a
  refund or by a lost chargeback. The database enforces it: a trigger makes the lock irreversible for the application role, and the ledger guard refuses any release for a locked merchant. New sales
  are still held. The reason is stored on the account (staff only) and never in the audit trail.
- **The database enforces the arithmetic** (migration `0018`): a `reserve` entry must hold exactly the reserve's amount, once; releases never exceed what was held; `reserves.released` must equal the
  ledger's releases (a trigger compares the two on every update); a reserve needs a succeeded payment of the same account, mode and currency within its amount; its identity is frozen; the history
  (`reserve_events`) is append-only.
- **Visibility.** Merchants: `GET /api/reserves/summary` returns only `[{ currency, retained }]` (team permission `balances:read`): no sale, no date, no percentage. Staff: a Reserves tab (every reserve with its
  sale, time and merchant, filters, totals held, a detail with the whole history) and a Reserve card on the merchant page (terms, held, released, lock).
- **Audited with facts, never with text:** `reserve.held`, `reserve.released`, `admin.reserve.terms_set` (before and after), `admin.reserve.released`, `admin.reserve.locked`.
- **Terms of Service** (version `2026-11-16`): the percentage of the ticket, the 0 % default, the 90-day maximum, use to cover refunds and chargebacks, the permanent block, refunding affected customers, and
  notifying the competent authorities of the seller's country.

**Out of scope (for now).** A reserve for test-mode sales, a per-merchant list of reserves in the merchant dashboard, notifications when a reserve is released, partial refunds releasing a share, and the
operational steps after a fraud lock (refunds to customers and reports to authorities are done by people, outside the product).

**Consequences.**

- Production needs migration `0018` applied before the deploy (new columns default to 0 % / 90 days: nothing changes for anybody until staff set a percentage).
- Existing merchants should be told about the updated Terms (the notifications and campaigns tools of the console can do it).
- A merchant with a reserve sees a lower **available** balance after each live sale: the Balances page shows the retained total so the difference is explained.
