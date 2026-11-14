# Architecture

## Overview

```
 Browser (React SPA)                    Reverse proxy / edge (TLS, HSTS, WAF)
      │  same-origin, cookie session            │
      ▼                                         ▼
 ┌────────────────────────── backend (Fastify) ──────────────────────────┐
 │ onRequest: session lookup → Origin check → CSRF token                  │
 │ rate-limit │ Zod validation │ guards (auth / verified / step-up / KYC)  │
 │ modules: auth · account · kyc · payments(+balances,payouts) · developers│
 │          checkout (sessions, /v1 API, webhooks) · gateway (Stripe/sandbox)│
 │ lib: crypto · password · totp · session · audit(hash chain) · mailer    │
 └───────────────┬───────────────────────────────┬────────────────────────┘
                 │ SQL (parameterised, pg pool)  │ encrypted files
        PostgreSQL (Supabase, via the pooler)   UPLOAD_DIR (→ object storage)
```

- `shared/` is the single source of truth for the **API contract** (Zod schemas, enums, money helpers). The API validates
  with it; the web app derives its types from it. A change to a schema is a change to the contract and shows up in both type-checks.
- In development the Vite dev server proxies `/api` so the browser sees one origin (required by `SameSite=Strict` cookies).
  In production the API can serve the built SPA (`WEB_DIST`) or sit behind a proxy that does.

## Repository layout

```
backend/               Fastify + TypeScript (@cashew/backend)
  src/config/          env parsing & validation (fails fast)
  src/lib/             crypto, password, totp, session, audit, mailer, errors, ids
  src/plugins/         guards (auth/CSRF/Origin/step-up/KYC)
  src/db/              async pg client (Db), migration runner, migrations/ (append-only), schema.sql generator, provisioning helpers
  src/modules/         auth · account · kyc · payout-accounts · payments · kpi · developers · checkout · gateway · webhooks · dev
  src/scripts/         seed-demo, seed-kpi, approve-kyc (dev only), dump-schema, create-db, dev-db (local PostgreSQL)
  src/dev/             embedded PostgreSQL helper (dev tooling, never imported by the server)
  test/                vitest (Fastify inject) on a real PostgreSQL started once per run (embedded-postgres), one database per test file
frontend/              React + Vite + TypeScript (@cashew/frontend)
  src/app/             router, providers, route guards
  src/components/      ui/ (design system), charts/
  src/features/        auth · onboarding · home · payments · balances · kpi · developers · settings · checkout · legal
  src/lib/             api client, session, formatting
shared/                Zod schemas, enums, money helpers (API contract, @cashew/shared)
database/              schema.sql (generated from the migrations) + README
docs/                  architecture, security, api, environment, development, adr/
scripts/               setup.mjs (creates backend/.env with fresh secrets)
```

What lives where and who imports what: [`project-structure.md`](project-structure.md).

Rules: modules never reach into each other's tables except through that module's service; every query is scoped by `account_id`; no
business logic in route handlers beyond orchestration; shared types come from `@cashew/shared`.

## Domain model

```
accounts 1───* users            (MVP: one user per account; the account owns KYC + money)
accounts 1───* kyc_documents    (encrypted files)      accounts 1───* bank_accounts (USDT wallets, encrypted address)
accounts 1───* payments  ──*  ledger_entries  (append-only; balance = SUM)
          a payment exists only with an outcome: succeeded | failed | refunded (never "pending")
accounts 1───* checkout_sessions  (a payment LINK: open | completed | expired; provider/provider_ref → Stripe PaymentIntent or sandbox)
          checkout_sessions 1───0..1 payments  (same id; the payment is created when the card attempt has an outcome; no payment = simulated or unpaid)
accounts 1───* payouts   ──1  ledger_entry (debit)
accounts 1───* idempotency_keys (24 h)      provider_events (processed webhook event ids)
accounts 1───* api_keys · webhooks 1───* webhook_deliveries *───1 webhook_events (outbox, ADR-0011)
users    1───* sessions · login_challenges · email_tokens · mfa_backup_codes
accounts 1───* fee_rules (NULL account = platform defaults)
audit_log (hash-chained)      login_attempts (lockout counters)      dev_outbox (dev only)
```

### Money

Two currencies, **USD** and **EUR**, each with its own balance; there is no FX conversion in the MVP. Amounts are integers in minor
units (cents). A succeeded payment writes `+amount` and `−fee` ledger entries available after the settlement delay (T+2); the fee is the merchant's configured rate ([fees.md](fees.md), ADR-0015); balances
are `available` (`available_on <= now`) and `pending` (funds captured but not yet settled; unrelated to payment status). See ADR-0004.

### Card payments

Merchants create _payment sessions_ (a `checkout_sessions` row, i.e. a payment link, + a gateway intent) with a secret API key on `/v1`; the customer pays on
the hosted page `/pay/:id` with Stripe's Payment Element (card data never reaches us); the signed Stripe webhook books the payment
and the ledger (creating the `payments` row, which reuses the session's id). `modules/gateway` hides Stripe behind `PaymentGateway` (`ctx.gateways.forMode(mode)`; the built-in sandbox replaces it
in test mode when no Stripe test key is set), `modules/checkout` holds the shared service functions used by every entry point (API,
dashboard, sandbox confirmation, webhook, expiry sweep). Details: [`payments.md`](payments.md), ADR-0008.

### Test vs live mode

Every payment, ledger entry, payout and API key carries `mode ∈ {test, live}`. Test mode is always available (sandbox). Live mode is
unlocked only when `accounts.kyc_status = 'approved'` and is enforced server-side.

### KYC state machine

```
not_started ──(business step saved)──▶ in_progress ──(submit)──▶ pending_review ──▶ approved
                                            ▲                          │
                                            └────────── rejected ◀─────┘
```

Registration only collects contact details, email and password. Identity verification happens **after** sign-in as a 4-step wizard
(business type & country → legal details → documents → payout wallet). Each step is a draft; `submit` needs a verified email and
all steps complete. Review/approval is out of scope for this repo (a dev endpoint/script and `KYC_AUTO_APPROVE` simulate it).

## Request lifecycle

Machine entry points live outside `/api`: `/v1/*` (secret API key, per-key limits, no cookies/CSRF/CORS) and `/webhooks/*` (provider
signature over the raw body, own JSON parser). Neither runs the cookie/Origin/CSRF hook.

1. `onRequest`: parse cookie → look up `sha256(token)` → reject expired/idle/revoked → attach `req.auth`.
2. For `POST/PUT/PATCH/DELETE`: `Origin` must be allow-listed; authenticated requests need a matching `x-csrf-token`.
3. Rate limit (global + per-route), then body/query/params validated by Zod (`.strict()`).
4. Route guards (`requireAuth`, `requireVerifiedEmail`, `requireRecentAuth`, `requireKycApproved`).
5. Service logic inside a DB transaction where money or multiple rows are involved; audit event recorded.
6. Errors map to one envelope `{ error: { code, message, fields?, requestId } }`.

## Configuration

All configuration is environment-driven and validated at boot (`backend/src/config/env.ts`; template `backend/.env.example`, full reference in [`environment.md`](environment.md)). Required secrets: `ENCRYPTION_KEY`
(32 bytes, base64) and `PASSWORD_PEPPER` (≥ 32 chars) — generate with `npm run setup`. Optional `STRIPE_TEST_*` / `STRIPE_LIVE_*`
credentials enable Stripe (prefix-checked at boot, see `payments.md`).

## Deployment shape (production)

```
 Browser ── HTTPS ──▶ Render edge (TLS, HTTP/2, certificate) ── HTTP + X-Forwarded-* ──▶ ONE web service (Node, node backend/dist/server.js)
                                                                                           │
   same origin https://app.example.com :                                                   ├─ /               built React app (frontend/dist, pre-compressed, strict CSP)
   the session cookie (__Host-, Secure,                                                    ├─ /api /v1 /webhooks   the API (JSON, no-store)
   SameSite=Strict) only works there                                                       ├─ /healthz /readyz     liveness / readiness (no auth, no logs)
                                                                                           │
                       ┌───────────────────────────────────────────────────────────────────┼──────────────────────────────┐
                       ▼ SQL over TLS (pooler, role cashew_app, RLS)         ▼ SMTP + STARTTLS (queue, retries)   ▼ HTTPS (Payment Element, webhooks in)
              Supabase Postgres                                    E-mail provider (Resend / Postmark / SES)   Card processor (test mode first)
              (data, backups, PITR)                                SPF + DKIM + DMARC on the sender domain      POST /webhooks/<processor>/test|live
                       + encrypted KYC files on the Render persistent disk (UPLOAD_DIR=/var/data/uploads)
```

- **One origin.** The API serves the built web app (`WEB_DIST`, default `<repo>/frontend/dist` in production): `/assets/*` immutable for a year, everything else revalidated, pre-compressed
  Brotli/gzip chosen at build time, SPA fallback for client routes, JSON 404 for unknown `/api`, `/v1`, `/webhooks`. There is no separate static host (a different origin would break the `__Host-`/`SameSite=Strict` cookie).
- **Proxy trust.** `TRUST_PROXY` is a hop count (Render: `1`) or a list of proxy addresses: the client IP (rate limits, audit) and the protocol (HSTS) are read from `X-Forwarded-*` only as far as that allows.
- **Health.** `/healthz` never touches a dependency; `/readyz` checks the database (`SELECT 1`, 2 s timeout), that no migration is pending, and the mail transport. A deploy with a wrong SMTP password stays "not ready" and
  the platform keeps the previous version; a provider outage later is only reported as `degraded` (HTTP 200), never a reason to restart.
- **Lifecycle.** On `SIGTERM` the server stops accepting connections, drains in-flight requests (up to 10 s), flushes the mail queue, stops its timers and closes the database pool; an uncaught exception or unhandled rejection is logged (sanitised) and the process exits non-zero so the platform restarts it.
- **Database.** Schema changes are applied by a human (SQL Editor: `database/app-role.sql`, then `database/schema.sql`); the server's role cannot change the schema and refuses to start on an outdated one.
- **Scaling limits today.** Rate limits and webhook timers are per process, and uploads live on a single disk: one instance. Move uploads to object storage and limits to Redis before adding instances (`docs/security.md` §11).

Step-by-step set-up: [`deployment.md`](deployment.md). Containers: the repository `Dockerfile` (same service, any host).

## Decisions

Recorded in [`docs/adr/`](adr/): monorepo & TypeScript stack, server-side sessions, PostgreSQL on Supabase (ADR-0003 superseded by ADR-0013), money as integers + ledger,
KYC inside the authenticated app, field-level encryption, test/live modes, Stripe gateway + sandbox, sessions vs payments (ADR-0010).

## Database access and concurrency

The API talks to PostgreSQL through `backend/src/db/client.ts` (node-postgres, async). `await db.one/all/run` take `?` placeholders (converted to `$1…`; values are always bound),
`db.tx(fn)` runs `fn` on one dedicated connection and routes every query made inside it to that connection (so helpers need no connection argument), and a nested `tx` is a savepoint.
The data layer has real concurrent connections (no single writer), so each critical section takes an explicit lock or uses a conditional write (payout creation locks the account row, provider
events are deduped with `ON CONFLICT` and the session row is locked, idempotency keys are reserved with `ON CONFLICT`, the audit hash chain takes an advisory lock just before COMMIT, ...). The whole table
is in [ADR-0013](adr/0013-postgresql-on-supabase.md). The server connects through Supabase's transaction pooler as the least-privilege role `cashew_app`; Row Level Security and the append-only triggers
protect the data even from the Supabase Data API.
