# ADR-0003 — SQLite for local/MVP, Postgres for production

**Status:** Superseded by [ADR-0013](0013-postgresql-on-supabase.md) — the move to Postgres described below as "before production" has been done; `node:sqlite` is no longer used anywhere.

**Context.** The goal is a system that runs locally with zero setup, but production must be a managed, replicated database. Native
modules (better-sqlite3) complicate installs.

**Decision.** Use Node's built-in `node:sqlite` (WAL, foreign keys ON, `STRICT` tables, `BEGIN IMMEDIATE` transactions) behind a small
`Db` wrapper with an append-only SQL migration runner. SQL is kept portable (no SQLite-only features beyond `STRICT`, `INTEGER PRIMARY KEY`).

**Consequences.** (+) `npm install && npm run dev` works anywhere. (−) before production, port the `Db` wrapper and migrations to Postgres
(`pg` + the same migration files adjusted for `TIMESTAMPTZ`, `BIGINT`, `JSONB`) — mechanical because queries are parameterised and
centralised. Single-writer SQLite is fine for dev/MVP but not for horizontal scaling.
