# Cash.ew

Multi-currency payments platform (**USD** and **EUR**) with a Stripe-inspired dashboard: secure sign-in, simple sign-up, identity
verification (KYC) inside the app, payments, balances, payouts and developer tools.

> **Status: MVP / pre-production.** Card payments run through Stripe (test mode by default, or the built-in sandbox without keys); card data goes
> from the browser to Stripe and never touches this API. Withdrawals are paid in USDT and sent by staff by hand (no automated sender yet).
> See [`docs/security.md`](docs/security.md) §11 for what must be done before going live.

## Run locally

Needs Node >= 22.13 (see `.nvmrc`) and npm >= 10. No database server to install and no Docker: `npm run dev` starts a real PostgreSQL (the `embedded-postgres` npm package) on 127.0.0.1:54329.

```bash
npm install
npm run setup        # creates backend/.env from backend/.env.example with fresh secrets (mode 600)
npm run seed:demo    # optional demo data (demo@cash.ew / Demo-Password-2026!)
npm run dev          # backend -> :4000, frontend -> http://localhost:5173
```

Dev emails (sign-up codes, reset links) appear at **http://localhost:5173/dev/mailbox**.
Public pages (no sign-in needed): **/terms** (Terms of Service) and **/privacy** (Privacy Policy). Their text and the company details live in `frontend/src/features/legal/` (`company.ts` holds the placeholders to replace).

## Deploy

Online in a few clicks: **Render** runs ONE web service (the API and the built website on a single origin) and **Supabase** holds the Postgres database; e-mail goes through SMTP
(Resend, Postmark or Amazon SES). Step-by-step for the owner (no technical knowledge needed): **[`docs/deployment.md`](docs/deployment.md)**, in Portuguese **[`docs/deployment.pt-BR.md`](docs/deployment.pt-BR.md)**.

- `database/`: the two SQL files that create the Supabase database (`app-role.sql`, then `schema.sql`) and the exact steps: **[`database/README.md`](database/README.md)**.
- `render.yaml`: the Render Blueprint (every environment variable declared; secrets are asked for by Render, never stored in git).
- `Dockerfile` + `.dockerignore`: the same single service as a container (Fly.io, Railway, your own server).
- `npm run secrets:generate`: prints a fresh `ENCRYPTION_KEY` and `PASSWORD_PEPPER` (generate once, never change).
- `npm run check:secrets`: scans the files to be committed for keys and passwords (also runs in CI).
- `npm run smoke:prod` (after `npm run build`): starts the built server in production mode and drives Chrome through sign-up, sign-in, a payment and sign-out (also runs in CI as `deploy-check`).
- `GET /healthz` (liveness) and `GET /readyz` (database, schema, mail): [`docs/environment.md`](docs/environment.md).
- Environment variables: [`docs/environment.md`](docs/environment.md) (templates `backend/.env.example`, `frontend/.env.example`) · database: [`database/README.md`](database/README.md) ·
  what must be done before going live: [`docs/security.md`](docs/security.md) section 11 · production topology: [`docs/architecture.md`](docs/architecture.md).

## What's in the box

| Area       | Highlights                                                                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth       | Sign-up with contact details + email + password only · Argon2id + pepper · lockout · 6-digit e-mail code at sign-up · password reset · TOTP 2FA + backup codes · step-up re-auth · device/session management              |
| Onboarding | KYC wizard _after_ login (business type → legal details → documents → payout wallet), live mode unlocks on approval                                                                                                       |
| Money      | USD and EUR balances on an append-only ledger · test/live modes · withdrawals in USDT (flat fee, wallets, staff-driven) with double-spend protection                                                                      |
| Payments   | Card payments (USD/EUR) via Stripe PaymentIntents + hosted checkout · payment sessions API (`/v1`, idempotency keys) · signed webhooks · refunds · built-in sandbox gateway — [`docs/payments.md`](docs/payments.md)      |
| Developers | API keys (hash-only storage, shown once) · signed webhook delivery (HMAC, outbox, retries, send-time SSRF guard) — [`docs/webhooks.md`](docs/webhooks.md)                                                                 |
| Platform   | Hash-chained audit log · field-level encryption · strict CSP · CSRF + Origin checks                                                                                                                                       |
| Staff      | Staff console at `/admin`: merchants, sales, identity verification, payout-wallet review and the USDT withdrawal desk · separate realm, mandatory authenticator, step-up, roles, audit — [`docs/admin.md`](docs/admin.md) |

## Repository

```
backend/    BACKEND   Fastify + TypeScript API (PostgreSQL)           -> @cashew/backend
frontend/   FRONTEND  React + Vite web app and design system          -> @cashew/frontend
shared/     CONTRACT  Zod schemas used by both (the API contract)     -> @cashew/shared
database/   schema.sql (generated, complete schema) + README.md
docs/       architecture · security · api · environment · development · adr/
scripts/    setup.mjs
```

Frontend and backend import only from `shared`, never from each other. Details: [`docs/project-structure.md`](docs/project-structure.md).

## Documentation

- [Project structure](docs/project-structure.md) · [Environment variables](docs/environment.md) · [Database](database/README.md) · [Architecture](docs/architecture.md) · [Security model](docs/security.md) · [API reference](docs/api.md) · [Card payments (Stripe)](docs/payments.md) · [Merchant webhooks](docs/webhooks.md) · [KPI dashboard](docs/kpi.md) · [Staff console](docs/admin.md)
- [Developer portal & example project](docs/developer-portal.md) · [Development guide](docs/development.md) · [ADRs](docs/adr/README.md) · [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md)

## Common commands

`npm run dev` · `npm test` · `npm run typecheck` · `npm run lint` · `npm run format:check` · `npm run build` · `npm run smoke:prod` · `npm run check:secrets` · `npm run secrets:generate` · `npm run migrate` · `npm run db:schema` · `npm run db:create` · `npm run admin:create` · `npm run admin:reset`

## Roadmap (not in this MVP)

Stripe Connect / an automated USDT sender with on-chain reconciliation & dispute handling (card payments via Stripe PaymentIntents are in: see `docs/payments.md`) · FX between USD/EUR · team members & roles · back-office KYC review ·
invoicing/checkout products · Postgres + Redis + object storage for production.
