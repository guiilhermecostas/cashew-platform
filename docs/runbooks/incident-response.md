# Incident response runbook

What to do, in order, when something looks wrong. Written for a small team: one **incident lead** (decides, keeps the log) and whoever has dashboard access.
Related: [`../security.md`](../security.md) section 9, [`key-rotation.md`](key-rotation.md), [`backup-restore.md`](backup-restore.md), [`security-monitoring.md`](security-monitoring.md).

**Rules.** Never paste a secret into chat, tickets or this repository. Write down the time of every action (UTC). Preserve evidence before you delete anything
(export the logs and the audit rows first). Do not "fix forward" a suspected breach by deploying new code before you have contained it.

## 0. Severity

| Level  | Examples                                                                                                                         | Respond within |
| ------ | -------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| **S1** | Money moved that should not have; secret or database leaked; audit chain broken; staff account taken over; KYC documents exposed | immediately    |
| **S2** | Credential-stuffing wave; one merchant account taken over; webhook secret leaked; vulnerable dependency exploited in the wild    | 1 hour         |
| **S3** | Suspicious but unconfirmed activity; vulnerability report with no sign of exploitation; outage without data risk                 | 1 business day |

## 1. First 15 minutes (any severity)

1. Open an incident log (a private document): who, when, what was seen, by which alert or report.
2. Decide whether to **stop traffic**: Render > service > **Suspend Service** (the site goes down, nothing else changes; resume when safe). Use it for S1.
3. Freeze money movement without taking the site down: in the staff console set **Admin > Payout settings** limits to the minimum, or block the affected accounts
   (Admin > merchant > Block: every `/v1` call answers `403 account_blocked`, withdrawals stop). Blocking is audited and reversible.
4. Export evidence: Render > **Logs** (and your log stream), the `audit_log` rows around the incident, the Supabase **Logs** for the time window.
5. Check the audit chain (section 5). A broken chain turns the incident into a tampering investigation.

## 2. Playbooks

### 2.1 Suspected session theft or one merchant account takeover (S2)

1. Block the account in the staff console (stops withdrawals and the API).
2. Revoke its sessions (SQL editor, admin role). `revoked_at` is a text timestamp:
   ```sql
   UPDATE sessions SET revoked_at = to_char(now() AT TIME ZONE 'utc','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
   WHERE user_id IN (SELECT id FROM users WHERE account_id = '<acct_id>') AND revoked_at IS NULL;
   UPDATE api_keys SET revoked_at = to_char(now() AT TIME ZONE 'utc','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE account_id = '<acct_id>' AND revoked_at IS NULL;
   ```
3. Review the account's audit trail (`login.*`, `password.*`, `mfa.*`, `payout_account.*`, `payout.*`, `apikey.*`, `webhook.*`). Check the wallet and the webhook URL were not changed.
4. Any LIVE withdrawal still `pending`: do **not** process it. Contact the merchant over a channel you already trusted (not the e-mail on the account if it was changed).
5. Unblock only after the merchant re-verified identity, reset the password and re-enrolled the authenticator.

### 2.2 Credential-stuffing / brute-force wave (S2)

1. Look at `login.failed`, `login.mfa_failed` rates per IP and per account ([`security-monitoring.md`](security-monitoring.md)).
2. Put a WAF / bot rule in front (Cloudflare proxy, rate rule on `/api/auth/*`), or temporarily lower the in-app limits (code change, then deploy).
3. Accounts with a successful login right after many failures: treat as takeover (2.1).
4. Force a password reset for accounts whose email appears in the wave (revoke sessions, tell the user).

### 2.3 Staff account compromised (S1)

1. Disable the staff user (`UPDATE staff_users SET disabled_at = <iso now> WHERE id = '<id>'` and revoke `staff_sessions`).
2. Set or tighten `ADMIN_ALLOWED_IPS` in Render > Environment (redeploys).
3. Review everything the staff id did: `admin.*` audit rows (`admin.kyc.details_viewed`, `admin.withdrawal.started`, `admin.payout_settings.updated`, `admin.acquirer.*`, `admin.staff.*`).
4. If `admin.acquirer.*` (payment-processor credentials) was touched: rotate those Stripe keys at the processor (key-rotation.md, section 3).
5. Re-create the staff user with `npm run admin:create` (new password and new authenticator secret).

### 2.4 A secret leaked (S1/S2)

Identify which one, then follow [`key-rotation.md`](key-rotation.md): `DATABASE_URL` (app password), `SMTP_PASS`, Stripe keys, `ENCRYPTION_KEY`, `PASSWORD_PEPPER`, GitHub / Render / Supabase tokens.
A secret that reached **git** is leaked even if the commit was deleted: rotate first, clean history second.

### 2.5 Database or backup exposed (S1)

1. Rotate the `cashew_app` password and the Supabase `postgres` password (key-rotation.md, section 2). Reset the Supabase service keys if the Data API was ever on.
2. Assume password hashes were copied: they are Argon2id over HMAC with the pepper, so they cannot be attacked offline **unless the pepper also leaked**. If it did, rotate the pepper (forces resets).
3. Assume encrypted columns were copied: safe only while `ENCRYPTION_KEY` did not leak. If it did: rotate the key (re-encryption job) and require KYC re-submission where the documents were exposed.
4. Personal data involved: go to section 4.

### 2.6 Audit chain verification failed (S1)

Freeze writes (Suspend Service), keep the database as it is (take a `pg_dump` for evidence), identify the first broken row id (`brokenAt`), compare with the last good Supabase backup / PITR point,
check Supabase **audit logs** for who connected as a privileged role. Restore only after the cause is understood ([`backup-restore.md`](backup-restore.md)).

### 2.7 Vulnerable dependency or supply-chain alert (S2/S3)

1. Is the vulnerable code reachable in production (`npm audit --omit=dev`, `npm ls <pkg>`)? Dev-only tools never run on the server.
2. Upgrade or add an `overrides` entry, run the full test suite, deploy. Record the advisory id in the CHANGELOG.
3. A **malicious** package version (typosquat, hijacked maintainer): rotate every secret that was available to the build (Render injects the environment into the build, so assume `DATABASE_URL`,
   `ENCRYPTION_KEY`, `PASSWORD_PEPPER`, `SMTP_PASS`, Stripe keys), and rebuild from a clean lockfile.

### 2.8 Vulnerability report (S3)

Acknowledge within 2 business days (SECURITY.md), reproduce, fix on a private branch, deploy, then credit the reporter. Keep the report e-mail address working (see the checklist).

## 3. Eradicate and recover

Fix the root cause, deploy, rotate what was exposed, verify (`/readyz`, a test payment in test mode, a staff sign-in), then lift the freeze step by step (unblock accounts, restore payout limits, resume the service).
Watch the alerts for 72 hours at a lower threshold.

## 4. Personal data breach (GDPR / LGPD)

A breach of personal data (identity documents, tax ids, bank/wallet details, e-mail addresses with activity) has legal clocks. Decide **with your lawyer** the same day:

| Law                      | Authority and deadline                                                                                     | Data subjects                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| GDPR (EU/EEA customers)  | Supervisory authority within **72 hours** of becoming aware, unless unlikely to result in a risk (art. 33) | Without undue delay if high risk (art. 34)                 |
| LGPD (Brazil)            | ANPD and the data subjects, within a reasonable time (ANPD guidance: 3 business days) (art. 48)            | Notify when the incident may cause relevant risk or damage |
| Payment processor / bank | Check the contract (Stripe, e-mail provider, wallet/bank partners): many require prompt notice             | n/a                                                        |

Record: what data, how many people, which countries, when it started and ended, what was done, contact point. Keep the incident log: it is your accountability record (GDPR art. 33(5)).

## 5. Verify the audit chain (do this in every S1)

`AuditService.verifyChain()` walks the whole `audit_log` and returns `{ ok, brokenAt? }`. Until a scheduled job exists (see [`security-monitoring.md`](security-monitoring.md), section 4), run it by hand
on a machine that has the production `DATABASE_URL` (the application role is enough):

```bash
npx tsx --env-file=backend/.env -e "import {loadEnv} from './backend/src/config/env.ts'; import {dbFromEnv} from './backend/src/db/connect.ts'; import {AuditService} from './backend/src/lib/audit.ts'; const db=dbFromEnv(loadEnv()); console.log(await new AuditService(db).verifyChain()); await db.close();"
```

(The one-liner is an untested sketch: the proper fix is a small `npm run audit:verify` script, see `security-monitoring.md` section 4.) Never run it with a copy of production secrets on a shared machine, and delete the shell history afterwards.

## 6. After the incident (within 5 days)

Blameless write-up: timeline, root cause, what detected it, what slowed us down, what changes (code, alerts, docs). Open the follow-up tasks. Update this runbook and `docs/security.md`.
