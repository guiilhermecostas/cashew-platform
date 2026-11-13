# ADR-0001 — Monorepo with TypeScript end-to-end

**Status:** Accepted

**Context.** The API and the web app must agree on request/response shapes and validation rules (especially for money and identity data).
Drift between them causes bugs and security gaps (client-side-only validation).

**Decision.** One npm-workspaces monorepo: `apps/api` (Fastify), `apps/web` (React/Vite), `packages/shared` (Zod schemas + helpers).
TypeScript strict mode everywhere. The API validates with the shared schemas; the web app infers types from them.

**Consequences.** (+) a contract change breaks both type-checks at once; one toolchain, one CI. (−) shared package must stay
framework-free; build tooling for the API bundles the shared source (`tsup noExternal`).

**Update (layout).** The folders were later renamed for clarity (the decision itself is unchanged): `apps/api` → `backend/` (`@cashew/backend`), `apps/web` → `frontend/` (`@cashew/frontend`),
`packages/shared` → `shared/` (`@cashew/shared`); a `database/` folder holds the generated SQL schema. See [`docs/project-structure.md`](../project-structure.md).
