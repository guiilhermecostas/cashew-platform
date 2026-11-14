# ADR-0016 — Blocking a merchant account

**Status:** Accepted

**Context.** Staff need a way to stop a merchant immediately (suspected fraud, a chargeback spike, a legal request) without deleting anything and without a deployment. The stop has to be real — a
merchant's server keeps calling the API, a payout may be half-way through — and it has to be reversible, auditable and explained to the merchant without telling them why.

**Decision.**

- **State on the account.** Three nullable columns on `accounts`: `blocked_at`, `blocked_by` (staff id) and `block_reason` (an **internal** note, at most 300 characters). A `CHECK` keeps them together (all
  set or all empty). The history of blocks and unblocks is the audit trail (`admin.merchant.blocked` with the staff id and the reason, `admin.merchant.unblocked`).
- **What a block stops.** Everything that creates payments or moves money out, and nothing else:
  the public API `/v1/*` (every call, test and live key alike, answers `403 account_blocked`); payouts (test and live); every change of payout accounts (Settings and the verification wizard); payment
  links and simulated payments from the dashboard; creating new API keys; and **starting a new charge** on a link that is still open (the hosted checkout answers 404, as if the link did not exist, and
  reveals nothing about the merchant).
- **What a block does not stop.** Signing in and every read (balances, payments, settings, export); the verification wizard itself; revoking API keys and managing webhook endpoints; **refunds** from the
  dashboard (they return money to the customer and take it from the merchant); **results of charges already in flight** (provider webhooks are still booked — a result that exists is never dropped); and
  outbound webhooks to the merchant. Sessions are not revoked: the merchant sees the notice instead of being locked out of their own data.
- **Enforced twice.** A route-level guard (`requireNotBlocked`; the API-key plugin for `/v1`) gives the fast, uniform refusal. The services that decide about money check again **inside their own
  transaction, under the account row's lock** (`SELECT … FOR UPDATE`): payout creation and payout-account changes. A block takes the same lock, so work that was already past its route check either
  finishes before the block commits or waits and is refused after it. No payout can be created after a block has committed (a race test holds the block open and proves it, and fails if the lock is removed).
- **One refusal, one place.** `lib/account-block.ts` holds the error and the guards; the message and the support address come from `@cashew/shared` (`ACCOUNT_BLOCKED_MESSAGE`, `SUPPORT_EMAIL`), so the API
  error, the dashboard banner, the e-mails and the docs always say the same thing.
- **What the merchant is told.** The session carries only `account.blocked` (a boolean). The dashboard shows a non-dismissible notice on every page (and in the dialogs that would be refused), the API
  answers with the shared message, and the owner is e-mailed on block and on unblock. The reason, the time and the author never leave the staff API; the e-mails contain none of them.
- **Who may.** Permission `merchants:block` (reviewer and admin; `support` is read-only), a fresh authenticator code (step-up) for both directions, a required note. Idempotent: blocking a blocked
  account (or unblocking an active one) answers with the current state and writes no second audit entry and sends no second e-mail.

**Consequences.** (+) one switch stops the whole money path in one transaction, can be undone at once, leaves a trail and never loses a result that is already in flight. (−) a customer who already has a
checkout page open with a payment form can still finish that payment (it is in flight; it is booked and refundable); a block is per account, not per user; there is no automatic block, no expiry
("blocked until"), and no separate "frozen balance" state — payouts are simply impossible. Blocking one merchant's keys without blocking their dashboard, or blocking by rule (chargeback ratio), are follow-ups.
