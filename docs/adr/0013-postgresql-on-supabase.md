# ADR-0013 — PostgreSQL on Supabase: roles, RLS deny-all, pooler, locking, timestamps as text

**Status:** Accepted · supersedes [ADR-0003](0003-sqlite-then-postgres.md)

**Context.** The platform goes online: the database becomes a managed **Supabase (PostgreSQL 15+)** project and the API runs on **Render**.
SQLite relied on one writer and on synchronous code (a request handler could not be interleaved with another one between a read and the
write that depended on it). PostgreSQL has real concurrency, and Supabase adds its own exposure: every table in `public` is reachable through
the project's Data API (PostgREST) by the `anon` / `authenticated` roles unless it is locked down. Money integrity, the security model and the
tests had to survive the move unchanged.

**Decisions.**

1. **One engine.** PostgreSQL 15+ everywhere: production (Supabase), local development and the tests (a real PostgreSQL started from Node with the
   `embedded-postgres` npm package: no Docker). `node:sqlite` is gone. The old `backend/data/cashew.db` is left on disk as a backup; no data is migrated.
2. **Driver and access layer.** `pg` (node-postgres) with a `Pool`; an async `Db` class with the ergonomics of the old one: `await db.one/all/run`,
   `?` placeholders converted to `$1…` (quote/comment/dollar-quote aware; every value is a bound parameter), `tx(fn)` and `ping()`.
   `tx` runs `fn` on **one dedicated connection** inside BEGIN/COMMIT (ROLLBACK on error) and routes every `db.*` call made inside it to that
   connection through `AsyncLocalStorage`, so helper functions need no connection argument and cannot accidentally escape the transaction. A nested
   `tx` is a SAVEPOINT. A deadlock / serialization failure re-runs the (database-only) body, at most 3 times. `int8` / `numeric` are parsed to JS numbers
   and an unsafe integer throws (all money is integer minor units, far below 2^53). `@typescript-eslint/no-floating-promises` is an error for the
   backend: a forgotten `await` cannot reach `main`.
3. **Transaction-pooler safe.** Render has no IPv6, so the server connects through Supabase's **Supavisor pooler** (`aws-0-<region>.pooler.supabase.com`,
   user `cashew_app.<project-ref>`). Port 6543 = transaction mode, 5432 = session mode; the code works on **transaction mode**: it only uses
   transaction-scoped state (BEGIN/COMMIT, `SET LOCAL`, `FOR UPDATE`, `pg_advisory_xact_lock`), no session settings, no session-level advisory locks, no named
   prepared statements. Timeouts are set per role (`ALTER ROLE … SET statement_timeout`), which survives a pooler, and per transaction (`SET LOCAL`).
4. **Connection security.** `DATABASE_URL` is the only database setting of the server (`DATABASE_CA_CERT`, `DATABASE_POOL_MAX`,
   `DATABASE_STATEMENT_TIMEOUT_MS` tune it). In production the URL must request TLS (`sslmode=require|verify-ca|verify-full`; the certificate is always verified,
   against Node's trust store or the PEM in `DATABASE_CA_CERT`), must use the role `cashew_app` (never `postgres` / `service_role`), and the admin URL must not be set on the server.
5. **Least privilege.** The schema is owned by the admin role (`postgres`). The server connects as **`cashew_app`**: LOGIN, not superuser / CREATEDB / CREATEROLE /
   REPLICATION / BYPASSRLS, owns nothing, and has only the per-table privileges the code needs. `ledger_entries` and `audit_log` are **append-only**: no UPDATE/DELETE
   for `cashew_app`, plus a trigger that refuses UPDATE / DELETE / TRUNCATE for everybody, owner included.
6. **RLS deny-all for the Data API.** Row Level Security is enabled on **every** table. The only policy of each table is `FOR ALL TO cashew_app`; `anon`,
   `authenticated` and `service_role` have **no policy and no privileges** (revoked on tables, sequences and functions, today's and future ones via `ALTER DEFAULT PRIVILEGES`).
   Even with the Data API left on, it can read and write nothing. Turning it off in the dashboard is the primary defence; this is the second wall. (`service_role` is
   revoked too, although it bypasses RLS: without privileges a leaked service key still reaches nothing.) The Supabase `anon` / `service_role` keys are never used by this project.
7. **Schema.** A single clean baseline `0001_init` replaces the SQLite history (nothing ever ran on Postgres). `database/schema.sql` is generated from the migrations
   and is paste-ready for the Supabase SQL Editor (idempotent; includes `schema_migrations`); `database/app-role.sql` creates the role first. A test applies the file and the
   migrations to two empty databases and compares the catalogs (columns, types, defaults, constraints, indexes, triggers, RLS, policies, grants).
   The **server never migrates**: its role cannot, and it refuses to start when the database is behind (`assertSchemaCurrent`). Migrations run with the admin role
   (`npm run migrate`, `DATABASE_ADMIN_URL`, advisory-locked so two runners never overlap) or are pasted (`npm run migrate -- --print`).
8. **Timestamps stay TEXT** (ISO-8601 UTC, `…T…Z`): lexicographic order is chronological order, every comparison, cursor and test keeps its meaning, and the port changes no
   behaviour. `timestamptz` is a listed follow-up (see below). Money is `BIGINT`; 0/1 flags stay `INTEGER` with CHECKs.
9. **Dialect conversions.** `STRICT` dropped; `COLLATE NOCASE UNIQUE` e-mail → unique index on `lower(email)` (no extension) and every lookup uses `lower(email) = lower(?)`;
   `AUTOINCREMENT` → `GENERATED ALWAYS AS IDENTITY`; `INSERT OR IGNORE/REPLACE` → `ON CONFLICT`; `changes` → `rowCount`; `rowid` ordering of the dev mailbox → an explicit `seq`
   identity column; the registered SQL fold function of the payment search → `lower()` + `translate()` over the accented Latin letters (generated from the same JS function, so they cannot drift).

**Locking strategy (what replaces "one writer").** Default isolation is READ COMMITTED; every critical section is explicit:

| Critical section                                                   | Mechanism                                                                                                                                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Payout creation (balance check + payout + ledger entry)            | `SELECT … FOR UPDATE` on the owning `accounts` row inside the transaction: payouts of one account queue up, each reads the balance the previous one left            |
| Provider events / payment state changes (webhook, sandbox, refund) | `INSERT … ON CONFLICT DO NOTHING` on `provider_events` (dedupe), then `FOR UPDATE` on the `checkout_sessions` row in its own statement, then the read               |
| Test refund                                                        | conditional `UPDATE … WHERE status = 'succeeded'`; the row lock makes a concurrent second refund re-check and match nothing                                         |
| Idempotency keys                                                   | `INSERT … ON CONFLICT DO NOTHING` reserves the key; a loser reads the reservation                                                                                   |
| TOTP replay, backup codes, e-mail tokens, login challenges         | single conditional `UPDATE … WHERE … RETURNING / rowCount`: the database decides who won                                                                            |
| Sign-up / payout-request code attempts                             | the attempt is claimed with `UPDATE … SET attempts = attempts + 1 WHERE attempts < 5 RETURNING` BEFORE the code is compared: parallel guesses cannot exceed the cap |
| Login lockout and throttle counters                                | `INSERT … ON CONFLICT DO NOTHING` then `SELECT … FOR UPDATE` then update                                                                                            |
| KYC state, document count, endpoint / key count limits             | `FOR UPDATE` on the owning `accounts` row                                                                                                                           |
| One payout account per currency, one user per e-mail               | partial unique index / unique index on `lower(email)`; the loser gets a clean 409 / "expired" answer                                                                |
| Audit hash chain                                                   | `pg_advisory_xact_lock` taken as the LAST step before COMMIT (the append is deferred to a `beforeCommit` hook), the previous hash is read after the lock            |
| Migrations                                                         | `pg_advisory_xact_lock` inside the transaction of each migration                                                                                                    |

Because the audit append is deferred to just before COMMIT, the global chain lock is always the last lock a transaction takes and is held only for one insert, so it cannot
take part in a deadlock with row locks, and an audit entry exists if and only if the transaction that caused it committed. The in-process per-payment mutex around provider refunds
(`withLock`) is unchanged: the API runs as one instance on Render; a second instance would still be safe for the ledger (the booking is idempotent per provider total) but could
send two different partial refunds of one payment to the provider at once (follow-up).

**Consequences.** (+) real concurrency, managed backups / point-in-time recovery, horizontal scaling of the API becomes possible, the Data API is neutralised even if left on,
the same engine in dev, test and production. (−) every query is a network round trip (the Supabase region should match Render's: the project is in us-east-1, so the service runs in Render's Virginia region and European customers see ~90-100 ms extra latency); the connection budget of the pooler must be shared by
`instances × DATABASE_POOL_MAX`; Supavisor transaction mode forbids session features, so none are used.

**Follow-ups.** `timestamptz` columns (migration + one cast layer; text stays valid until then); a cross-instance lock around provider refunds before running more than one API instance;
`pg_cron`/scheduled sweeps instead of in-process timers when several instances run; table partitioning of `audit_log` / `webhook_events` if volume demands it.
