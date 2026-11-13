# ADR-0014 — Staff console (`/admin`): a separate realm for people who run Cash.ew

**Status:** Accepted

**Context.** Somebody at Cash.ew has to read merchants and sales, review identity verifications (including their documents) and approve or reject payout accounts. Those actions
move the product's trust boundary: a staff session can unlock live payments for a business and decide where money may go, so it is a far more valuable target than any merchant session.
Until now the capability existed only as service functions (`approveKyc`, `approvePayoutAccount`, ...) reachable from scripts and dev routes.

**Decision.**

- **A separate realm, not a flag on merchants.** Staff live in their own tables (`staff_users`, `staff_sessions`, `staff_login_challenges`), never in `users`: no request, bug or migration can turn a
  merchant into staff. They have their own cookie (`__Host-cw_admin` in production, `cw_admin` in development), their own CSRF secret and their own session service. The merchant API ignores the staff
  cookie and the staff API ignores the merchant cookie (tested in both directions). The merchant request hook skips `/api/admin` so a merchant cookie can neither authenticate there nor make a staff
  request fail with a merchant CSRF error.
- **Same origin, same app.** `/admin` is a route of the existing web app and `/api/admin` a plugin of the existing API. The cookies are `SameSite=Strict`/`__Host-`, so they need one origin anyway (ADR-0002);
  a second domain would add CORS, a second deployment and a second set of headers for no security gain. The admin bundle is lazy-loaded, so merchants never download it. Pages and API answers carry
  `X-Robots-Tag: noindex, nofollow` and `Cache-Control: no-store`.
- **Mandatory authenticator at every sign-in.** Password (Argon2id + pepper, the same hashing as merchants) and then a TOTP code, always. A correct password only yields a 5-minute challenge with 5 attempts
  (claimed atomically); the session exists only after the code. There is no staff member without an authenticator secret (the column is `NOT NULL`) and no backup code: a lost device is reset with the CLI.
  Wrong passwords, unknown and disabled accounts answer identically (same error, same Argon2 work). Lockout reuses `LoginGuard` with its own key prefix, and a correct password does **not** clear the failure
  counter (only a full sign-in does), so a stolen password cannot be used to reset the budget of code guesses.
- **Step-up for decisions.** Every state-changing action (approve/reject a verification or a payout account, disable/enable staff) needs an authenticator code entered within the last 5 minutes
  (`recent_auth_required`). The code entered at sign-in counts. A TOTP step can be used once (claimed atomically).
- **Roles from one table.** `support` (read merchants, payments, payout accounts), `reviewer` (+ read and decide verifications and payout accounts), `admin` (+ audit trail, staff). The table
  (`ROLE_PERMISSIONS` in `@cashew/shared`) is the single source for the server's checks and for what the web app shows. Every route names its permission; tests walk every route against every role.
- **Least data.** Staff see a payout account's holder and masked label, never the bank details (the encrypted column is not even selected). The decrypted verification application and the documents are
  shown to `kyc:review` only, and **every** such read is an audit event (`admin.kyc.details_viewed`, `admin.kyc.document_viewed`). Documents download as attachments with `nosniff` and a sandboxed CSP.
- **A payout account is approved only for a verified business** (409 otherwise), and a decision is taken only on what is waiting for review: the update itself checks the status, so two reviewers deciding at once
  produce one decision and one 409 (never an approval over a rejection). The reviewer is recorded (`accounts.kyc_reviewed_by`, `bank_accounts.reviewed_by`) and named in the audit entry (`admin.*` types).
- **Provisioning is out of band.** There is no sign-up or invitation e-mail. An operator who holds the database credentials runs `npm run admin:create`, which hands over a one-time temporary password and the
  authenticator secret (shown once, never stored in clear). The first sign-in forces a new password (which also needs a fresh code). `npm run admin:reset` re-issues both and signs the member out everywhere.
- **Optional network allow-list.** `ADMIN_ALLOWED_IPS` (IPs/CIDRs) makes `/api/admin` answer a plain 404 to every other address, before any authentication work. It trusts only the client address Fastify derives
  from `TRUST_PROXY`, so a spoofed `X-Forwarded-For` changes nothing. Recommended in production; off by default because it needs fixed office/VPN addresses.
- **Shorter sessions:** 15 minutes idle, 8 hours absolute (merchants: 30 minutes / 12 hours). Disabling a member revokes their sessions at once.

**Consequences.** (+) a stolen password, a stolen cookie or a merchant account is not enough to decide anything; every sensitive read and decision leaves an audit entry that names the person; the rules live
in one module (`modules/admin`) and are enforced server-side. (-) staff need an authenticator app and, for decisions, a fresh code every five minutes; losing the device needs an operator with the database
credentials. Not done (follow-ups): four-eyes approval for large decisions, WebAuthn/passkeys instead of TOTP, an in-app invitation flow, per-merchant suspension and refunds from the console, and a
read-only view of payouts. Reading lists (merchants, payments, the audit trail) is not audited per request (the access is controlled by role and recorded at sign-in).
