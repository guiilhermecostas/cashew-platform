# Key rotation runbook

Every secret, where it lives, how to change it without an outage, and what breaks if you get it wrong. Schedule: **90 days** for credentials humans can see (SMTP, Stripe, tokens),
**immediately** after any suspected leak, **on every departure** of someone who had dashboard access. `ENCRYPTION_KEY` and `PASSWORD_PEPPER` are permanent today: read sections 4 and 5 first.

Where secrets live: Render > service > **Environment** (runtime) and your **password manager** (the copy of record, two people). Never in git, chat or tickets.

| Secret                                     | Where it is used                                  | Rotation difficulty        | Section |
| ------------------------------------------ | ------------------------------------------------- | -------------------------- | ------- |
| `DATABASE_URL` (the `cashew_app` password) | Render                                            | Easy (a minute of errors)  | 2       |
| Supabase `postgres` password               | Only you, SQL Editor / `DATABASE_ADMIN_URL` tools | Easy                       | 2       |
| Stripe keys / webhook secrets              | Render env or staff console (encrypted in DB)     | Easy                       | 3       |
| `SMTP_PASS`                                | Render                                            | Easy                       | 6       |
| `PASSWORD_PEPPER`                          | Render                                            | **Hard** (every password)  | 5       |
| `ENCRYPTION_KEY`                           | Render                                            | **Hard** (re-encrypt data) | 4       |
| GitHub / Render / Supabase access tokens   | Your machine, CI                                  | Easy                       | 7       |

After **every** rotation: wait for the deploy, check `https://<app>/readyz` returns `{"status":"ok",...}`, sign in, make a test payment in test mode, then revoke the old credential.

## 1. Before you start

- Announce a short maintenance window if the step says "a minute of errors".
- Have the new value ready in the password manager **before** you change the old one.
- Do rotations with two people for production keys, and write the date in the incident/maintenance log.

## 2. Database passwords

**`cashew_app` (the application role).**

1. Generate: `openssl rand -base64 36 | tr '+/' '-_' | tr -d '='`.
2. Supabase > **SQL Editor** (as `postgres`): `ALTER ROLE cashew_app WITH PASSWORD '<new>';` then delete the snippet from the editor's history.
3. Render > Environment: update `DATABASE_URL` (keep `?sslmode=require`, user `cashew_app.<project-ref>`). Save: Render redeploys; connections with the old password fail until then.
4. Check `/readyz` (`database: ok`).

**`postgres` (admin).** Supabase > **Project Settings > Database > Database password > Reset database password**. It is never in Render. Update your password manager and your local `DATABASE_ADMIN_URL`.
Do this whenever someone who knew it leaves. If the Data API or the `service_role` key were ever enabled, also rotate the JWT secret (Project Settings > JWT / API keys) and keep the Data API **off**.

## 3. Stripe and the payment processor

Keys saved in the staff console are encrypted in the database (`admin.acquirer.*` audit events); keys set as environment variables live in Render.

1. Stripe Dashboard > **Developers > API keys > Roll key** (choose an expiry for the old key: 12-24 hours). For a restricted key create a new one and delete the old.
2. Webhook: **Developers > Webhooks > your endpoint > Roll secret**.
3. Update the new values (console: Admin > Acquirer; or Render env `STRIPE_*`). The app picks console changes up within ~15 seconds on every instance.
4. Confirm a test payment and a webhook delivery succeed (Stripe > Webhooks > Recent deliveries), then let the old key expire.
   Use a **restricted** key with only the permissions the platform calls (PaymentIntents, Refunds), never the full secret key, where Stripe allows it.

## 4. `ENCRYPTION_KEY` (AES-256-GCM field and file encryption)

**Today there is no automatic rotation.** `encryptField` always writes `v1.` and `decryptField` rejects any other version; KYC files (`encryptBuffer`) have **no version marker**. Replacing the key makes all of this unreadable:
`accounts.kyc_details_enc`, `users.mfa_secret_enc` / `mfa_pending_enc`, `staff_users.mfa_secret_enc`, payout-wallet `details_enc` (both tables), `webhooks.secret_enc`, the acquirer `secrets_enc`, and every file under `UPLOAD_DIR`.

**Lost key** = that data is gone: users must redo KYC and 2FA, webhook secrets must be re-created, processor keys re-entered. This is why two people hold a copy.

**Leaked key (S1)** - until a key ring exists, the recovery is:

1. Contain (incident-response.md): suspend or block, snapshot the database and the disk (backup-restore.md) so nothing is lost.
2. Take the database and the uploads offline from the leaked key's perspective: the attacker also needs a copy of the data (database or disk). If both may have leaked, treat all KYC data as exposed (breach notification).
3. Run a one-off **re-encryption script** on a trusted machine with the admin connection: for each column above decrypt with the old key and re-encrypt with the new key **using the same AAD**; for each file in `UPLOAD_DIR` decrypt/encrypt the blob. Run it inside a transaction per table, verify by decrypting everything with the new key, then switch the env var.
4. Replace `ENCRYPTION_KEY` in Render only after step 3 finished (a deploy with the new key and old data = outage), then destroy the old key.

**Recommended code change (so that rotation becomes a routine):** `ENCRYPTION_KEYS="v2:<key>,v1:<key>"` (first = current), `encryptField` writes the current version, `decryptField` selects the key by the `vN.` prefix, `encryptBuffer` gets a
version header, a `npm run rekey` script re-encrypts everything lazily/in batches, and a test proves old ciphertext still decrypts. Until then do not promise rotation to auditors.
Longer term: wrap data keys with a KMS/HSM (envelope encryption) so the master key is never in an environment variable.

## 5. `PASSWORD_PEPPER`

Passwords are `Argon2id(HMAC-SHA256(pepper, password))`. A new pepper invalidates every stored hash. **Second use:** the payout-wallet uniqueness column is `HMAC-SHA256(PASSWORD_PEPPER, "wallet:<network>:<address>")` (`payout-accounts/accounts.ts`), so a new pepper also silently disables duplicate-wallet detection until those values are recomputed (decrypt each address with `ENCRYPTION_KEY`, recompute, update). Add that step to any pepper rotation, or give the wallet HMAC its own key.

- **Leak of the pepper only** (no database copy): the pepper is useless without hashes; rotate on the normal schedule with the plan below.
- **Leak of pepper and database**: S1. Rotate and force resets.
  Plan: ship a code change that accepts `PASSWORD_PEPPERS` (new first, old second) and re-hashes on the next successful login (verify with the old, store with the new), run for 90 days, then force a reset for accounts that never signed in.
  Without that change: set the new pepper, revoke all sessions, and send every merchant and staff member a password-reset (staff: `npm run admin:reset`). Expect a support spike.

## 6. E-mail provider

Create a new SMTP credential at the provider (Resend: new API key with "Sending access"; Postmark: server token; SES: new SMTP credentials), put it in Render `SMTP_PASS` (and `SMTP_USER` if it changes),
wait for `"mail":"ok"` in `/readyz`, then delete the old credential. A leaked SMTP credential lets an attacker send phishing **from your domain**: also read the provider's activity log for the exposure window.

## 7. Platform and developer tokens

| Token                          | Rule                                                                                                                                                                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GitHub personal access tokens  | Fine-grained only, one repository, `Contents: read/write` and `Pull requests`, **30-day expiry**, never "classic" `repo`. Prefer SSH keys / `gh auth login` with a hardware key (passkey). Revoke at github.com > Settings > Developer settings. |
| Render API key                 | Create only if you automate something; Account Settings > API Keys; rotate every 90 days; never in CI unless needed.                                                                                                                             |
| Supabase access token (`sbp_`) | Account > Access Tokens; only for CLI use; delete after use.                                                                                                                                                                                     |
| Repository / CI secrets        | None are required by the current workflows (`GITHUB_TOKEN` is automatic). Keep it that way.                                                                                                                                                      |
| Staff and merchant sessions    | After any suspected leak: revoke all (`UPDATE sessions/staff_sessions SET revoked_at = ...`).                                                                                                                                                    |

## 8. Leaver checklist

Remove from GitHub (and revoke their tokens/SSH keys), Render, Supabase, Stripe, the e-mail provider, DNS registrar, password manager; disable their `staff_users` row and revoke sessions;
rotate every secret they could read (anyone who could open Render > Environment saw all of them).
