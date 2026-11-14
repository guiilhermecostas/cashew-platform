# ADR-0012 — Payout accounts: two factors, manual review, one per currency

**Status:** Accepted. Superseded in part by [ADR-0017](0017-usdt-payouts.md): a payout account is now a USDT wallet (network + address), several can be active, and a new wallet also waits a cooling-off period. The two factors and the manual review stay as described here.

**Context.** Where payouts go is the most valuable thing an attacker with a stolen session can change. A password re-check (the step-up we already use) is not enough
for that, and a bank account that can receive live payouts the second it is typed has no human in the loop.

**Decision.**

- A payout (bank) account has a **status**: `in_review` -> `approved` | `rejected` (removal is a soft delete). **Live payouts only go to an `approved` account.** Test payouts are unaffected.
- **One active account per currency** (`in_review` or `approved`, not removed): enforced by the service (helpful `payout_account_exists`) and by a partial UNIQUE index (no race).
- **Before identity approval** accounts are added in the verification wizard, created `in_review` and approved in the same transaction as the business (the identity review covers them). **After
  approval** the wizard route refuses and accounts are added in Settings > Payouts through a **two-step confirmation**: a code e-mailed to the user **and** a code from their authenticator app
  (TOTP must already be on), submitted together; the request (details encrypted, 10 minutes) is destroyed after 5 wrong attempts. A wrong TOTP counts against the sign-in lockout.
  The new account then waits for review. Removal needs the authenticator code too.
- **Approval is manual**, done by Cash.ew staff in the staff console ([ADR-0014](0014-staff-console.md), `/admin`). The backend capability is
  `approvePayoutAccount` / `rejectPayoutAccount` (state-checked, transactional, audited, e-mails the owner); the console calls it behind a staff session, a fresh authenticator code and the rule that the
  business must already be verified. Development-only routes under `/api/dev` call the same functions.

**Consequences.** (+) a stolen session cannot redirect money without the user's phone and mailbox, and nothing receives live payouts unreviewed; the rules live in one place
(`modules/payout-accounts`) and the database backs the invariant. (-) a legitimate change takes a review cycle and requires two-factor authentication; accounts already in place are
backfilled as approved when their business was (migration 0007). Not done (follow-up): a delay before a freshly approved account can receive payouts, and cancelling payouts that were already
requested when an account is removed.
