# ADR-0019 — Payment provider keys in the database, managed in the staff console

**Status:** Accepted

**Context.** The Stripe keys lived in the server's environment (`STRIPE_*`). Changing them meant a deployment, the secrets sat in the hosting dashboard, and there was no record of who changed what or when.
The owner wants an **Acquirer** page in the staff console where an administrator configures the keys, with the platform using what is saved there. The keys move real money, so the page itself must be among the
best-protected things in the system, and the design must take the next provider (MB WAY, with other credentials) without rework.

**Decision.**

- **Storage.** One table, `acquirer_credentials`, one row per `(provider, mode)` (migration `0007_acquirer_credentials`). The secret fields (secret key, webhook signing secret) are one AES-256-GCM blob
  (`secrets_enc`) whose AAD is `acquirer:<provider>:<mode>`: copying a ciphertext to another row (another mode, another provider) fails closed. The publishable key is public by design and stored readable. The
  console only ever receives **hints** (`sk_live_…a1b2`: prefix and last four characters), computed when the keys are saved. `version` is bumped on every write. Row Level Security, a policy for the
  application role only and no privilege for the Data API roles, like every table.
- **Resolution order, per mode.** (1) what is saved in the console, (2) the legacy `STRIPE_*` variables (kept as a fallback so existing deployments keep working; shown as "Environment (legacy)"), (3) nothing:
  test uses the built-in sandbox, live answers `503 payments_unavailable`. Live **never** falls back to the sandbox, and a test credential is never used for live. If stored credentials cannot be decrypted (the
  encryption key changed) the mode is **refused** instead of silently using other keys, and the console says so.
- **The registry stays synchronous.** `GatewayRegistry` keeps its API (`forMode`, `byName`, `stripe`) and holds the gateways in memory. It is loaded **before the server listens**, reloaded right after an
  administrator changes the keys (same instance), and re-checked every 15 seconds by comparing `version` (other instances converge within seconds). A failed reload keeps the gateways that were working and logs a
  warning without any key. A payment created earlier keeps working through the gateway **name** it was created with; after a rotation within the same Stripe account it is served by the new key (refunds, cancels).
- **Changing keys is the most guarded action of the console.** `acquirer:read` and `acquirer:manage` are **administrators only**: reviewers and support cannot even see the status. A change (`PUT`, `DELETE`, and
  `POST …/verify`) needs, in the request: the staff session, Origin and CSRF like every call, a **fresh single-use authenticator code**, strict body validation, and for live keys the typed word `LIVE`. The
  code is checked first (wrong codes count against the sign-in lockout and are audited), the keys are checked for shape and **mode consistency** (no `sk_test_` in live, no mixing, no placeholders), then
  **verified with Stripe** (`balance.retrieve`: a key Stripe refuses is not saved, and one whose mode Stripe reports differently is refused), and finally **one transaction** spends the code (claimed atomically on
  `staff_users.mfa_last_step`, so of two parallel requests with one code only one wins), re-reads the stored row under its lock, writes the encrypted credentials and the audit entry.
- **No separate step-up window.** Every other decision asks for a code entered in the last five minutes. Here the code is part of the request, so it is _itself_ the proof — strictly stronger than the window — and
  asking for a second one would only make the administrator wait for the next 30-second code. A stale window therefore does not block a change that carries a valid fresh code.
- **Webhook secrets.** A new configuration needs all three keys. Replacing keys of the **same** Stripe account (the account id Stripe reported) may leave the signing secret empty: the stored one is kept.
  Keys of another account must come with that account's signing secret. A rotated secret takes effect at once on the instance that saved it, within seconds on the others (Stripe's own rotation grace period
  covers the gap).
- **Never leaves the server.** Keys are never in an answer (only hints), an audit entry (`admin.acquirer.updated|removed|verified|verify_failed|totp_failed` carry the provider, mode, field names, hints, the Stripe
  account id and the staff id), a log line (`secretKey`, `publishableKey` and `webhookSecret` are censored wherever they appear), an e-mail (every active administrator is told who changed what, with no key), the
  address, web storage or the browser's query cache (the console sends keys in mutations only and empties every field on close and after saving).
- **Provider-ready.** The provider list is a constant in `@cashew/shared`; the table, the routes and the page are keyed by provider. A new provider adds its entry, its key rules and its gateway.

**Consequences.** (+) keys are changed in seconds without a deployment, by named people, with a trail and an e-mail to every administrator; a stolen session alone cannot change them (it also needs the authenticator);
the hosting dashboard no longer has to hold the secrets. (−) the keys now depend on `ENCRYPTION_KEY`: **losing it loses them** (and the KYC and wallet data it already protects), so back it up with the same care;
a compromised administrator account with its authenticator can swap the keys, which is why only administrators have the permission and every change is mailed to all of them; the verification makes a call to Stripe
with the typed key (bounded: fixed host, 15 s timeout, 10 changes per hour per address). Follow-ups: a second administrator's approval for live changes, scoped restricted keys documentation, MB WAY credentials.
