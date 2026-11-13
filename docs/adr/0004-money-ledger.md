# ADR-0004 — Money as integers + append-only ledger

**Status:** Accepted

**Decision.** All amounts are integers in minor units (`amount: 1999` = $19.99 / €19.99); there is no floating point arithmetic on money.
Balances are never stored: they are `SUM(ledger_entries.amount)` per (account, mode, currency), split into _available_ and _pending_ by
`available_on`. Entries are append-only; corrections are new entries. Payout creation re-checks the balance inside one transaction that first locks the owning account row
(`SELECT … FOR UPDATE`, see ADR-0013) to prevent double spending. The ledger and the audit trail also refuse UPDATE/DELETE in the database itself. USD and EUR are separate balances; no implicit FX.

**Consequences.** (+) auditable, reproducible balances; no drift. (−) balance reads aggregate rows (index on account/mode/currency;
add periodic snapshots if volume demands it).
