# Development guide

## Prerequisites

Node ≥ 22.13 (see `.nvmrc`) and npm ≥ 10. No Docker and no database to install: PostgreSQL comes from the `embedded-postgres` npm package. Layout: [`project-structure.md`](project-structure.md). Variables: [`environment.md`](environment.md).

## First run

```bash
npm install
npm run setup          # writes backend/.env (from backend/.env.example) with fresh ENCRYPTION_KEY / PASSWORD_PEPPER and a local DATABASE_URL (mode 600, never committed)
npm run seed:demo      # optional: demo account + sample data
npm run dev            # local PostgreSQL (:54329), backend on :4000, frontend on :5173  → open http://localhost:5173
```

Demo login (after `seed:demo`): `demo@cash.ew` / `Demo-Password-2026!`. Emails (verification, password reset) are not sent in
development — open **/dev/mailbox** in the web app (or `GET /api/dev/mailbox`). `KYC_AUTO_APPROVE=true` (default in `backend/.env.example`)
approves a submitted KYC after ~3 s; or run `npm run dev:approve-kyc -w @cashew/backend -- someone@example.com`.

Card payments work out of the box in test mode through the built-in sandbox gateway. To use real Stripe test mode see [`payments.md`](payments.md)
(`STRIPE_TEST_*` in `backend/.env`, `stripe listen --forward-to localhost:4000/webhooks/stripe/test`).

To receive **merchant webhooks** on your own machine (Developers > Webhooks) set `WEBHOOK_ALLOW_PRIVATE_TARGETS=true` in `backend/.env`: endpoints may then use
`http://localhost:PORT`. It is development only (the API refuses to boot with it in production) and never opens private networks. The Example project tab ships a
receiver (`POST /webhooks/cashew`). Reference: [`webhooks.md`](webhooks.md).

Use `http://localhost:5173` (or `127.0.0.1:5173`) — both are in `APP_ORIGIN`; any other host is rejected by the Origin check by design.

## Scripts

Run from the repository root. `-w @cashew/backend` / `-w @cashew/frontend` target one package.

| Command                                    | What it does                                                                                                                                                                                         |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run setup`                            | Create `backend/.env` with fresh secrets (never overwrites)                                                                                                                                          |
| `npm run dev`                              | Local PostgreSQL (`dev:db`, 127.0.0.1:54329, data in `backend/data/pg`) + backend (`tsx watch`, :4000) + frontend (Vite, :5173); or `dev:db` / `dev:backend` / `dev:frontend`                        |
| `npm test`                                 | All tests (backend: Vitest + Fastify inject; frontend: Vitest + Testing Library)                                                                                                                     |
| `npm run typecheck`                        | `tsc --noEmit` for every package                                                                                                                                                                     |
| `npm run lint` / `format` / `format:check` | ESLint / Prettier (also enforces the import direction between packages)                                                                                                                              |
| `npm run build`                            | Shared check, then frontend build (`frontend/dist`), then backend bundle (`backend/dist`)                                                                                                            |
| `npm run start`                            | Run the built backend (loads `backend/.env`)                                                                                                                                                         |
| `npm run migrate`                          | Apply pending migrations with the admin role (`DATABASE_ADMIN_URL`); `-- --print` prints the SQL to paste into Supabase                                                                              |
| `npm run db:schema`                        | Regenerate `database/schema.sql` from the migrations (`-w @cashew/backend -- --check` to verify)                                                                                                     |
| `npm run db:create`                        | Create the tables of an empty database from `database/schema.sql` (admin role; refuses a database that already has tables)                                                                           |
| `npm run docs:llm -w @cashew/frontend`     | Regenerate `frontend/public/llms*.txt` (a test fails when they are stale)                                                                                                                            |
| `npm run audit:deps`                       | `npm audit` for production dependencies                                                                                                                                                              |
| `npm run check:secrets`                    | Scan the files to be committed for keys, passwords and private keys (also in CI)                                                                                                                     |
| `npm run secrets:generate`                 | Print a fresh `ENCRYPTION_KEY` / `PASSWORD_PEPPER` for production (writes nothing)                                                                                                                   |
| `npm run smoke:prod`                       | After `npm run build`: run the BUILT server in production mode and drive Chrome end to end (CI: `deploy-check`; first time: `npx playwright-core install chromium`, or have Google Chrome installed) |

### Development and demo scripts (backend)

These live in `backend/src/scripts/`, load `backend/.env` and **refuse to run when `NODE_ENV=production`** (they create verified users or approve KYC).

| Command                                                                         | What it does                                                           |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `npm run seed:demo`                                                             | Demo account (`demo@cash.ew` / `Demo-Password-2026!`) with sample data |
| `npm run seed:kpi -w @cashew/backend -- <email> [--days 90] [--per-day 14] ...` | Many sample payments for an existing account, to try the KPI dashboard |
| `npm run dev:approve-kyc -w @cashew/backend -- <email>`                         | Approve an account's KYC by hand (when `KYC_AUTO_APPROVE` is off)      |

Other files in that folder (`bootstrap.ts`, `dump-schema.ts`, `create-db.ts`) are shared start-up code and the database tools above.

## Conventions

- **TypeScript strict** everywhere; no `any` without a comment. Shared contract lives in `shared`.
- **Adding an endpoint**: (1) add/extend the Zod schemas in `shared`; (2) implement the route in the right module with
  `parse(schema, …)`, the right guards, rate limit and audit; (3) scope every query by `account_id`; (4) add tests incl. an
  unauthenticated and a cross-account (IDOR) case; (5) document it in `docs/api.md`.
- **Migrations** are append-only (`backend/src/db/migrations`). Never edit a shipped one; after adding one run `npm run db:schema` and commit `database/schema.sql` (a test fails otherwise).
- **Environment variables**: add each new one to `backend/src/config/env.ts`, `backend/.env.example` and [`environment.md`](environment.md).
- **Dependency direction**: frontend and backend import only from `shared`, never from each other (enforced by lint).
- **Money** is an integer in minor units. Never use floats for amounts.
- **Secrets/PII** never in logs, audit `meta`, URLs or the client's storage.
- **Commits**: Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`); small, reviewable PRs.
- **UI**: use the components in `frontend/src/components/ui` (documented in its README); do not add inline scripts or `dangerouslySetInnerHTML`.

## Testing notes

API tests run against a REAL PostgreSQL: `vitest` globalSetup starts one (embedded-postgres, random port, torn down at the end), builds a migrated template database, and every `makeApp()` clones its own database from it (~0.2 s) and connects as the application role `cashew_app`, exactly like production. `t.admin` is the superuser of that throw-away cluster for what the application role must not do (see `tamper` in `test/helpers.ts`); a second `makeApp({}, { database })` is a second server instance on the same data, which is how the race tests get real concurrent connections. Requests use Fastify `inject`; Stripe is replaced by `test/fake-stripe.ts` (webhook signatures are real); the `Client` helper behaves like a browser (keeps the cookie and CSRF token,
sends `Origin`). Lockout/limit tests rely on `NODE_ENV=test` relaxing per-route IP limits only (the lockout logic itself is not relaxed).

## Troubleshooting

- _"Invalid environment configuration"_ → run `npm run setup` (creates `backend/.env`); see [`environment.md`](environment.md).
- _`--env-file` ... not found_ when starting the backend → `backend/.env` is missing: run `npm run setup`.
- _403 `origin_invalid` in the browser_ → open the app through an origin listed in `APP_ORIGIN`.
- _403 `csrf_invalid`_ → the session token is missing/stale; reload the page.
- _`DATABASE_URL` / `ECONNREFUSED 127.0.0.1:54329`_ → the local database is not running: `npm run dev` starts it, or run `npm run dev:db`. Starting over: stop it and delete `backend/data/pg`.
- _"The database schema is not up to date"_ → run `npm run migrate` (or `npm run db:create` on an empty database).
- _Tests: a stray `postgres` process_ → the test run stops its PostgreSQL itself; if a run was killed hard, `pkill -f cashew-pg-` removes it.
