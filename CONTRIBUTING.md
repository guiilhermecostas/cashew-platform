# Contributing

1. Read [`docs/development.md`](docs/development.md) and [`docs/security.md`](docs/security.md).
2. Branch from `main`, keep PRs small and focused, use Conventional Commits.
3. Before opening a PR: `npm run typecheck && npm run lint && npm run format:check && npm test && npm run build`.
4. Security-relevant changes (auth, sessions, crypto, KYC, money) need a test for the failure case, an updated section in
   `docs/security.md` if a control changes, and review by a second person.
5. Never commit secrets, real personal data or `.env` files (only `*.env.example` templates are committed). Use `npm run setup` locally, and add every new variable to `backend/.env.example` and `docs/environment.md`.
6. Add an ADR (`docs/adr/`) for decisions that are costly to reverse.
7. Layout: `backend/`, `frontend/` and `shared/` (see [`docs/project-structure.md`](docs/project-structure.md)). Frontend and backend import only from `shared`. A schema change is a **new** migration in `backend/src/db/migrations/` followed by `npm run db:schema` (commit the regenerated `database/schema.sql`).

Definition of done: types are strict, inputs validated with a shared Zod schema, queries scoped by `account_id`, errors use the standard
envelope, tests cover the happy path + an unauthorised and a cross-account attempt, docs updated.
