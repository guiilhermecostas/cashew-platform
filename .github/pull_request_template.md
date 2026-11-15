## What and why

<!-- One or two sentences. Link the issue / ADR if there is one. -->

## Checklist

- [ ] `npm run typecheck && npm run lint && npm run format:check && npm test && npm run build` pass locally
- [ ] Inputs are validated with a shared Zod schema; queries are scoped by `account_id`; errors use the standard envelope
- [ ] A test covers the failure case (unauthorised, cross-account, invalid input), not only the happy path
- [ ] No secret, real personal data or `.env` file is part of this change (`npm run check:secrets` is clean)
- [ ] New environment variable? Added to `backend/.env.example`, `docs/environment.md` and (if needed) `render.yaml`; production boot refuses an unsafe value
- [ ] New dependency? Justified below (maintainer, downloads, install scripts: none for production packages), exact lockfile change reviewed
- [ ] Schema change? New migration + `npm run db:schema` (regenerated `database/schema.sql`), grants and RLS covered
- [ ] Docs updated (`docs/security.md` when a control changes, ADR when a decision is costly to reverse)

## Security-sensitive? (auth, sessions, crypto, KYC, money, staff console, webhooks, deploy)

- [ ] No
- [ ] Yes: second reviewer assigned, threat considered below

<!-- What can an attacker do with this change? Which control stops them? Which test proves it? -->
