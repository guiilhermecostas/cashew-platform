# ADR-0025: Hardening of the HTTP surface (independent audit, AUDIT-HTTP and AUDIT-OPS)

- Status: Accepted
- Date: 2026-11-14

## Context

An independent, read-only audit of every HTTP route family (AUDIT-HTTP-01…19) and of the supply chain, secrets and operations (AUDIT-OPS-01…23) found
no injection, no cross-tenant access and no authorisation gap, but a set of weaknesses that an attacker could chain: limits that one IPv6 network
could multiply by 2^64, password guesses that were counted only after they had been compared, a staff lockout that any stranger could trigger, an
unbounded CPU cost per unknown e-mail address, deploys that went live while the CI was red, and a few quieter leaks (tokens in URLs, no request
deadlines, a name resolver that shared the worker pool with password hashing).

## Decision

Each finding became a control with a test (`backend/test/http-hardening.test.ts`, `audit-http.test.ts`, `deploy-config.test.ts`, `scripts.test.ts`).
The ones that change how the system behaves:

1. **One identity per client network.** Every rate limiter keys on `clientKey(ip)`: IPv4 as is, an IPv6 address collapsed to its /64.
2. **Claim before compare.** A password attempt is reserved (row lock, counted) BEFORE the Argon2 comparison (`LoginGuard.claim`); a correct password
   hands the reservation back (`release`), a wrong one is already counted. A burst of 30 parallel guesses compares at most 5. Applies to sign-in,
   re-confirmation, password change and the staff console.
3. **Staff lockout per network.** One counter per (address, client network) plus a shared ceiling of 40 that never locks out the networks a member has
   already signed in from. `admin:create` and `admin:reset` clear every counter of an address (`login_attempts.subject`, migration 0012).
4. **Argon2 gate.** At most 2 hashes at a time, a bounded queue, and a 503 `service_busy` with `Retry-After` beyond it. The libuv pool is 12 threads
   (set before anything uses it). Webhook hostnames are resolved with c-ares, bounded overall (16) and per account (4), not with `getaddrinfo`.
5. **Structural body guard.** NUL bytes, nesting beyond 32, more than 5 000 values or arrays beyond 2 000 elements are a 400 before any schema runs.
   This is the mitigation behind the one dependency exception (`zod`, no fix on the 3.x line): time-boxed in `.audit-allowlist.json`.
6. **Equal work for known and unknown addresses** in forgot-password, and no attacker-chosen text in the sign-up code mail.
7. **Deadlines and budgets.** Request 30 s, headers 15 s, idle connection 60 s; uploads limited per network and overall per hour and refused before the
   disk is nearly full; `/readyz` cached for 5 s and rate limited.
8. **Tokens in the URL fragment** for password-reset and e-mail-verification links (never sent to a server, so never in an access log); the pages still
   read the old `?token=` form for one release.
9. **Reporting and disclosure.** CSP violations go to `/csp-report` (origins and directives only), `/.well-known/security.txt` is served, HSTS preload is
   an explicit switch.
10. **Fail closed at boot** on a hosting platform without `NODE_ENV`; `STRICT_ADMIN_NETWORK=true` makes `ADMIN_ALLOWED_IPS` mandatory (a loud warning
    otherwise, silenced only by `ADMIN_ALLOW_ANY_IP=true`).
11. **Pipeline.** The build runs no dependency script (`--ignore-scripts`), the base image is pinned by digest, the runtime image has no package
    manager, the audit gate keeps the `high` level and accepts only dated exceptions, and deploys wait for the CI (`autoDeployTrigger: checksPass`).

## Consequences

- A legitimate user is never locked out by someone else's guesses on the staff console, and an attacker gains nothing from many addresses of one network.
- Sign-in can answer 503 under extreme load instead of slowing everybody down; clients retry after `Retry-After`.
- `style-src-attr 'unsafe-inline'` stays in the CSP: the web app sets `style={{…}}` attributes in 120+ places; removing it would break the pages.
  Inline `<style>` elements and every `<script>` remain forbidden.
- `.npmrc` does not set `ignore-scripts`: the embedded PostgreSQL used by the tests finishes installing in a postinstall step. The build and the image
  pass `--ignore-scripts` themselves, which is where secrets are in the environment.
- Not done here, by design: CAPTCHA / bot scoring (needs the owner's provider keys), MFA mandatory before live API keys (a product decision), a shared
  rate-limit store (needed with a second instance).
