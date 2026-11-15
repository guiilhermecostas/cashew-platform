# Database

PostgreSQL 15+ (production: **Supabase**; local development and tests: a real PostgreSQL started from Node, no Docker). Decisions and the locking
strategy: [ADR-0013](../docs/adr/0013-postgresql-on-supabase.md).

| File           | What it is                                                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app-role.sql` | **Step 1.** Creates the role the server connects as: `cashew_app` (LOGIN, not superuser, no CREATEDB / CREATEROLE / BYPASSRLS), with its timeouts. Hand-written. Edit the password. |
| `schema.sql`   | **Step 2.** The complete current schema: 36 tables, indexes, append-only triggers, Row Level Security, privileges, and the `schema_migrations` rows. **Generated: do not edit it.** |

## Create the database in Supabase (the exact steps)

1. **Create the project** (supabase.com > New project). Pick the region closest to your Render service. Save the **database password** you choose: it is the
   password of the admin role `postgres`, which only you use, in the SQL Editor. It never goes into Render.
2. **Create the application role.** Open `database/app-role.sql`. On the line marked `CHANGE ME` put a long random password for `cashew_app`
   (`openssl rand -base64 36 | tr '+/' '-_' | tr -d '='`); the script refuses to run with the placeholder. Paste the whole file into **SQL Editor > New query** and Run.
   Then delete that snippet from the editor's history (it contains the password).
3. **Create the schema.** Paste the whole of `database/schema.sql` into a new query and Run (as `postgres`, the editor's default). It stops with a clear message if step 2 was skipped.
   Re-running is harmless (every statement is idempotent); it never alters or drops an existing table.
4. **Turn the Data API off** (Project Settings > Data API > disable "Enable Data API"). The schema is locked down anyway (below), but the first wall is not to expose it.
   Also do not use or share the project's `anon` / `service_role` keys: this project never needs them.
5. **Get the connection string for Render.** Project > **Connect** > _Transaction pooler_ (port **6543**). Render has no IPv6, so the direct host (`db.<ref>.supabase.co`) will not work: use the pooler host.
   Build the URL with the **application** role, not `postgres`:

   ```
   DATABASE_URL=postgresql://cashew_app.<project-ref>:<the cashew_app password>@aws-0-<region>.pooler.supabase.com:6543/postgres?sslmode=require
   ```

   (the user is `cashew_app.<project-ref>`: Supavisor routes by the part after the dot; URL-encode special characters of the password; production refuses a URL without TLS or with another role).
   Optional: download the project's CA certificate (Project Settings > Database > SSL) and put its PEM in `DATABASE_CA_CERT` if the connection fails with a self-signed-certificate error.

6. Put `DATABASE_URL` (and the rest of the variables, see [`docs/deployment.md`](../docs/deployment.md)) in Render. **Do not** set `DATABASE_ADMIN_URL` there. Start the service: it checks that the schema is current and refuses to start otherwise.

Later schema changes arrive as new migrations: run `npm run migrate -- --print` on your machine (with `DATABASE_ADMIN_URL` pointing at the project through the **session** pooler, port 5432, user
`postgres.<project-ref>`, or the direct host if you have IPv6) to get the pending SQL and paste it into the SQL Editor; or just run `npm run migrate` with that URL.

## What the schema does for security

- **Least privilege.** The server connects as `cashew_app`, which owns nothing and holds only the privileges the code needs, per table. It cannot create, alter or drop anything.
- **Append-only history.** `ledger_entries` and `audit_log` accept INSERT and SELECT only: no UPDATE / DELETE for `cashew_app`, and a trigger refuses UPDATE / DELETE / TRUNCATE for everybody (the table owner included).
- **Row Level Security on every table.** The only policy of each table is `FOR ALL TO cashew_app`. `anon`, `authenticated` and `service_role` (the roles behind Supabase's Data API) have **no policy and no privileges**
  (revoked on tables, sequences and functions, and from future objects through `ALTER DEFAULT PRIVILEGES`): even with the Data API on, it reads and writes nothing.
- **Timeouts per role.** `statement_timeout 15s`, `lock_timeout 10s`, `idle_in_transaction_session_timeout 30s` are set on the role, so they apply through a pooler.
- A backend test (`security-model.test.ts`) proves all of the above on a real database; `schema-sql.test.ts` proves this file equals what the migrations build.

## `schema.sql` is generated: do not edit it

The source of truth is the append-only migrations in `backend/src/db/migrations/` (`0001_init` baseline, `0002_admin_console`, `0003_fee_rules`, `0004_account_block`, `0005_usdt_payouts`, `0006_kyc_document_kinds`). To change the schema add a **new** migration and regenerate:

```bash
npm run db:schema               # rewrites database/schema.sql
npm run db:schema -- --check    # exit 1 when the file is out of date (CI)
npm test -w @cashew/backend     # schema-sql.test.ts: the file applied to an empty database must equal the migrated one (columns, types, defaults, constraints, indexes, triggers, RLS, policies, grants)
```

A new table must also be added to `APP_GRANTS` in the migration module (its privileges) - a test fails otherwise - so RLS, the policy and the grants are never forgotten.

## Local development and tests (no Docker)

```bash
npm run setup          # writes backend/.env with DATABASE_URL (cashew_app) and DATABASE_ADMIN_URL (postgres) for a local database, plus the two secrets
npm run dev            # starts the local PostgreSQL first (npm run dev:db), then the API and the web app
npm run dev:db         # only the database: 127.0.0.1:54329, data in backend/data/pg (git-ignored), applies pending migrations at every start
```

`dev:db` uses the `embedded-postgres` npm package (real PostgreSQL binaries downloaded by npm). To start over: stop it and delete `backend/data/pg`. The old SQLite file `backend/data/cashew.db` is **not used any more** and is
left untouched as a backup (its QA data is not migrated). The tests start their own throw-away PostgreSQL on a random port and delete it afterwards.

Other tools (use the **admin** role: `DATABASE_ADMIN_URL`; the server never needs it):

```bash
npm run db:create      # applies schema.sql to the (empty) database of DATABASE_ADMIN_URL; refuses a database that already has tables
npm run migrate        # applies pending migrations (advisory-locked: two runners never overlap)
npm run migrate -- --print   # prints the pending SQL instead (paste it into the Supabase SQL Editor)
```

The server **never migrates by itself** (its role cannot, on purpose); at boot it checks `schema_migrations` and refuses to start on a database that is behind, telling you what to run.

## Backup and restore

The database holds personal data and **encrypted** fields; encrypted KYC documents live in `UPLOAD_DIR` (on Render: see the deployment guide for persistent storage). Keep `ENCRYPTION_KEY` and `PASSWORD_PEPPER` safe
([`docs/environment.md`](../docs/environment.md)): without the key the encrypted data is unreadable.

- **Supabase**: use the project's backups (daily on paid plans; point-in-time recovery as an add-on). Restore from the dashboard.
- **Your own dump** (any PostgreSQL, also Supabase through the session pooler / direct host): `pg_dump "$DATABASE_ADMIN_URL" --format=custom --file cashew-$(date +%F).dump`;
  restore into an EMPTY database with `pg_restore --no-owner --dbname "$NEW_ADMIN_URL" cashew-....dump`, then run `database/app-role.sql` first if the role is missing. Test restores regularly.
- Local development: stop `dev:db` and copy `backend/data/pg`, or `pg_dump` against `127.0.0.1:54329`.

Keep backups encrypted and off the server; the uploads folder with mode `700`, files `600`.

## Tables

| Table                     | Purpose                                                                                                                    |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `schema_migrations`       | Migrations already applied (id + timestamp). The runner skips these.                                                       |
| `accounts`                | A merchant account: KYC status and the encrypted KYC details. Owns all money data.                                         |
| `users`                   | A person who signs in (e-mail, Argon2id hash, 2FA state, accepted terms). One per account for now.                         |
| `sessions`                | Server-side sessions, stored as the SHA-256 of the cookie value (+ CSRF secret, expiry, step-up time).                     |
| `login_challenges`        | Pending second factor after a correct password.                                                                            |
| `login_attempts`          | Lockout counters keyed by hash of the e-mail (independent of whether the account exists).                                  |
| `email_tokens`            | One-time e-mail verification and password-reset tokens (hash only).                                                        |
| `mfa_backup_codes`        | Hashed TOTP backup codes.                                                                                                  |
| `pending_registrations`   | Sign-up waiting for the 6-digit e-mail code; the account does not exist until it is proven.                                |
| `audit_log`               | Hash-chained, append-only security/audit events.                                                                           |
| `kyc_documents`           | Metadata of uploaded KYC files (the encrypted bytes are on disk in `UPLOAD_DIR`).                                          |
| `bank_accounts`           | Payout wallets (the historical table name): network, encrypted address, HMAC for uniqueness, masked label, review status.  |
| `payout_account_requests` | Wallet additions waiting for the e-mail code and manual review.                                                            |
| `payout_settings`         | One row: the platform's withdrawal fee, minimums, EUR→USD rate, limits and the two anti-takeover pauses.                   |
| `staff_users`             | Staff console accounts (separate from merchants): role, password hash, encrypted authenticator secret.                     |
| `staff_sessions`          | Staff sessions (SHA-256 of the cookie only) with the step-up time.                                                         |
| `staff_login_challenges`  | Short-lived second-factor challenges of staff sign-in.                                                                     |
| `fee_rules`               | Configurable fee rates: per merchant (or the platform defaults), method, currency and installments.                        |
| `ledger_entries`          | Append-only money ledger; a balance is always the SUM of entries. Amounts are integers in minor units.                     |
| `payments`                | Payments with an outcome (succeeded / failed / refunded), with the fee rate frozen at payment time. Never a "pending" one. |
| `checkout_sessions`       | Payment links / sessions (open, completed, expired) and their link to the processor intent.                                |
| `payouts`                 | Withdrawals in USDT: amount, frozen fee/rate, USDT amount, wallet, status, tx hash, idempotency key.                       |
| `api_keys`                | Merchant API keys (SHA-256 hash only; the secret is shown once).                                                           |
| `webhooks`                | Merchant webhook endpoints (encrypted signing secret, events, mode, health).                                               |
| `webhook_events`          | Outbox of merchant events, written in the same transaction as the state change.                                            |
| `webhook_deliveries`      | Delivery attempts of each event to each endpoint (status, retries, errors as fixed codes).                                 |
| `idempotency_keys`        | Stored `Idempotency-Key` results of the public API (24 h).                                                                 |
| `provider_events`         | Ids of processed processor (Stripe) webhook events, so replays are no-ops.                                                 |
| `dev_outbox`              | Development-only mailbox (e-mails are stored here instead of being sent).                                                  |
