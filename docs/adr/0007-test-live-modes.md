# ADR-0007 — Test and live modes enforced server-side

**Status:** Accepted

**Decision.** `mode ∈ {test, live}` is a column on payments, ledger entries, payouts and API keys, and a parameter on every list
endpoint. Test mode is always on (sandbox with simulated payments). Live mode and live credentials are gated by KYC approval in the API
(not only hidden in the UI). Live payouts additionally require MFA and a fresh password confirmation.

**Consequences.** (+) safe experimentation, clear launch checklist, no test/live data mixing. (−) every query must carry the mode
predicate — covered by tests and by the shared query schemas.
