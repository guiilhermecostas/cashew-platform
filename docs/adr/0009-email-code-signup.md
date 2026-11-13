# ADR-0009 — Sign-up proves the e-mail address with a 6-digit code before the account exists

**Status:** Accepted (refines [ADR-0005](0005-kyc-after-login.md))

**Context.** The first sign-up created the account immediately and e-mailed a link afterwards. That left unverified addresses in the
user table (anyone could park someone else's address), made "email already registered" observable, and gave the user a session
before we knew the address was theirs.

**Decision.** Sign-up is a two-step flow and the account **does not exist** until the address is proven:

1. `POST /api/auth/signup/start` — validates the form (shared Zod schema, password policy, consent), hashes the password with Argon2id,
   stores a short-lived `pending_registrations` row and e-mails a 6-digit code. Returns an opaque `registrationId` (256-bit, only its
   SHA-256 is stored) plus expiry/cool-down timestamps and a masked address.
2. `POST /api/auth/signup/verify` — `{ registrationId, code }`. On success, in one transaction: create account + user (e-mail already
   verified, accepted Terms/Privacy versions recorded), delete the pending rows, then open a normal session (new id, cookie, CSRF token).
   The UI shows the code in a modal and redirects to the dashboard.
3. `POST /api/auth/signup/resend` — new code, replaces the old one.

Controls: code = CSPRNG, stored only as `HMAC(pepper, registration:code)`, compared in constant time; 10 min validity, 1 h absolute;
5 wrong codes destroy the registration; resend cool-down 30 s and 5 sends per registration; 5 starts per address per hour; per-IP route
limits; plain password and plain code are never persisted; every outcome is audited (hashed e-mail only).

**No enumeration.** If the address already has an account (or the per-address limit is hit) the response is byte-for-byte the same shape and a
**decoy** registration is stored that can never verify (no code exists); the real owner receives an informational e-mail instead of a
code. Argon2 work is performed for decoys too, and mail is fire-and-forget, so timing is flat. This supersedes the "sign-up reveals
whether an email is registered" consequence recorded in ADR-0005.

**Consequences.** (+) no unverified accounts, no address squatting, no enumeration, consent versions on record. (−) one extra step (a
few seconds) and a hard dependency on e-mail delivery (production needs a real mailer with SPF/DKIM/DMARC — `docs/security.md` §11);
a user who mistypes the address must start again. The legacy `POST /api/auth/signup` was removed. `POST /api/auth/verify-email`
remains for re-verification flows.
