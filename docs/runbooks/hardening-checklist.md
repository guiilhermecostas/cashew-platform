# Hardening checklist (dashboards and repository)

Everything the **owner** must switch on outside the code, with the click path, plus the edits the **developers** must make to files this audit could not touch.
Menu names change over time: if a label differs, search the dashboard for the setting name. Tick each box and note the date.
Companion documents: [`incident-response.md`](incident-response.md), [`key-rotation.md`](key-rotation.md), [`backup-restore.md`](backup-restore.md), [`security-monitoring.md`](security-monitoring.md), [`../security.md`](../security.md).

## A. GitHub (owner)

- [ ] **Your account**: Settings > Password and authentication > two-factor with a **passkey or security key** (not SMS). Save recovery codes in the password manager.
- [ ] **Repository stays Private.** Settings > General > Danger zone: do not make it public before a full history review (this audit found no secret in history, see the report).
- [ ] **Branch ruleset for `main`**: Settings > Rules > Rulesets > New branch ruleset > target `main`, enforcement **Active**, **no bypass** (not even you):
  - Restrict deletions; **Block force pushes**; **Require linear history**.
  - **Require a pull request** (1 approval now, 2 when you have a teammate); dismiss stale approvals; **Require review from Code Owners**; require approval of the most recent push.
  - **Require status checks to pass** and "up to date": `verify`, `audit`, `deploy-check` (ci.yml), `Analyze (javascript-typescript)`, `gitleaks`, `lockfile`, `audit` (supply-chain), `review` (dependency review).
  - **Require signed commits** (see below). Require conversation resolution.
  - While you are the only maintainer GitHub will not let you approve your own PR: either add a second trusted reviewer account or temporarily keep "approvals = 0" **and** the required checks (still blocks broken or unscanned code).
- [ ] **Signed commits**: `git config --global gpg.format ssh && git config --global user.signingkey ~/.ssh/id_ed25519.pub && git config --global commit.gpgsign true`, then GitHub > Settings > SSH and GPG keys > **New SSH key > Key type: Signing key**. (Today all 9 commits are unsigned.)
- [ ] **Code security** (Settings > Advanced Security / Code security): enable **Dependency graph**, **Dependabot alerts**, **Dependabot security updates**, **Dependabot version updates**, **Secret scanning**, **Push protection**, **Private vulnerability reporting**.
      Code scanning / dependency review need GitHub Code Security on a private repo: if you buy it set the repository variable `GHAS_ENABLED=true` (Settings > Secrets and variables > Actions > Variables) to activate `codeql.yml` and `dependency-review.yml`.
- [ ] **Actions** (Settings > Actions > General): allow **GitHub-owned and verified creators only**; Workflow permissions **Read repository contents** only, **do not** allow Actions to create/approve PRs; fork pull requests: **Require approval for all outside collaborators**; turn on **Require actions to be pinned to a full-length commit SHA** once the workflows are pinned (section F).
- [ ] **Connected apps**: Settings > Applications > Authorized/Installed: the **Render** GitHub App must have access to **only this repository** (Repository access > Only select repositories). Remove unused apps, OAuth apps and deploy keys.
- [ ] **Personal access tokens**: Settings > Developer settings > revoke every classic token; use **fine-grained** tokens limited to this repository with an expiry of 30 days, or SSH keys. Do not follow the "use a token as password" tip for long-lived use.
- [ ] **Notifications**: Watch > Custom > Security alerts, so Dependabot / secret-scanning alerts reach you.
- [ ] Merge the new files under `.github/` (workflows, `CODEOWNERS`, `gitleaks.toml`, pull request template), then confirm each check ran once on a PR before marking it "required".

## B. Render (owner)

- [ ] **Account 2FA**: Account Settings > Security > enable two-factor; every workspace member too. Give people the lowest role that works (Viewer/Developer); **only Admins can open the Shell or read the Environment** which contains every secret.
- [ ] **Auto-deploy only after CI passes**: service > Settings > Build & Deploy > **Auto-Deploy: After CI Checks Pass** (also in `render.yaml`: `autoDeployTrigger: checksPass`). Today it is `commit`: a push to `main` is deployed even when CI is red (CI is red now: see AUDIT-OPS-01).
- [ ] **Pull-request previews off**: Settings > Pull Request Previews > **Disabled** (a preview environment would receive the environment variables of the service and run unreviewed code). Also set `previews: { generation: off }` in `render.yaml`.
- [ ] **Custom domain and TLS**: Settings > Custom Domains: add the domain, verify, wait for the certificate; confirm "Redirect HTTP to HTTPS". Then **disable the `onrender.com` subdomain** if the setting exists (Settings > Render Subdomain), so nothing bypasses your WAF/DNS. Set `APP_ORIGIN` to the custom origin exactly.
- [ ] **Environment**: every secret is `sync: false` (verified). Keep `NODE_ENV=production`, `KYC_AUTO_APPROVE=false`, `WEBHOOK_ALLOW_PRIVATE_TARGETS=false`. Set **`ADMIN_ALLOWED_IPS`** (office / VPN / your fixed IP): without it `/api/admin` answers from the whole internet. Never add `DATABASE_ADMIN_URL`.
- [ ] **Notifications**: Account/Workspace Settings > Notifications > failed deploys, service unhealthy, restarts, disk almost full: to e-mail **and** Slack/phone.
- [ ] **Log Stream**: Workspace Settings > Log Streams > add Better Stack / Datadog / Papertrail endpoint (retention beyond Render's short window; needed for investigations).
- [ ] **Disk**: service > Disks: snapshots on; usage alert; plan the move of KYC files to object storage (disk is 1 GB, single instance).
- [ ] **Health check**: Settings > Health Check Path `/readyz` (set in `render.yaml`). Note that a database blip makes the check fail and Render may restart the only instance: acceptable, but alert on it.
- [ ] **DDoS / WAF**: Render absorbs basic volumetric attacks, but offers no WAF or bot control. Put **Cloudflare** (free plan is enough) in front of the custom domain: proxied DNS record, SSL mode **Full (strict)**, **Always use HTTPS**, rate-limit rule for `/api/auth/*` and `/api/admin/*`, Bot Fight Mode, Managed WAF ruleset. Then **re-do the `TRUST_PROXY` check** (deployment.md step 4.5: with Cloudflare there are two proxies: `TRUST_PROXY=2` and verify the logged client IP is the real one, not a Cloudflare address).
- [ ] **API key**: do not create one unless you automate; if you do, rotate every 90 days.

## C. Supabase (owner)

- [ ] **Account 2FA**: Account > Security > Multi-factor (TOTP). In the organisation: Organization settings > Security > require MFA for members if your plan has it. Remove unused members; least role (Developer/Read-only, not Owner).
- [ ] **Data API off**: Project Settings > Data API (API) > disable **Enable Data API**. Do not copy or share the `anon` / `service_role` keys. If they were ever shown or the Data API was on: Project Settings > JWT / API Keys > rotate.
- [ ] **No other products exposed**: Auth, Storage, Realtime and Edge Functions are not used; keep them empty/disabled; Database > Replication: no publications.
- [ ] **Force SSL**: Project Settings > Database > SSL Configuration > **Enforce SSL on incoming connections**. Download the CA certificate and set `DATABASE_CA_CERT` in Render to get certificate **verification against the Supabase CA** (production boot already refuses a URL without `sslmode`).
- [ ] **Network restrictions**: Project Settings > Database > Network Restrictions > allow only the **Render outbound IP addresses** of your service (Render > service > Connect > Outbound) plus your own fixed IP for admin work. Test a deploy right after (if `/readyz` shows `database: fail` revert and read the Supabase docs: restrictions apply to direct connections and may behave differently through the pooler).
- [ ] **Backups**: Database > Backups: daily backups present; add **Point in Time Recovery**; see [`backup-restore.md`](backup-restore.md). Do a restore drill into a throw-away project.
- [ ] **Passwords**: `postgres` password in the password manager only; `cashew_app` password rotated every 90 days ([`key-rotation.md`](key-rotation.md)). Delete the SQL Editor snippet that contained the password (`app-role.sql`).
- [ ] **Logs and advisors**: Logs & Analytics: enable a **Log Drain** if the plan allows, otherwise export weekly; Advisors > **Security Advisor**: fix every warning (RLS, exposed functions, extensions). Alerts: Project Settings > Notifications.
- [ ] **Access tokens**: Account > Access Tokens: delete all not in active use.
- [ ] **Compute/connection limits**: keep `DATABASE_POOL_MAX` x instances below the pooler client limit (single instance today).
- [ ] **Region and DPA**: us-east-1 stores EU/BR personal data in the US: record the legal basis (SCCs) and sign Supabase's DPA (Organization > Legal documents) before launch.

## D. DNS, e-mail, domain (owner)

At the registrar: **2FA/passkey**, **registrar lock**, auto-renew, **DNSSEC** on, a role account (not a personal mailbox) as the contact. CAA: allow only the authorities Render uses (`0 issue "letsencrypt.org"` and `0 issue "pki.goog"`; check Render's current list) plus `0 iodef "mailto:security@<your-domain>"`.

| Record (on the sending domain)  | Value                                                                                                               | Notes                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| SPF `TXT @`                     | `v=spf1 include:<provider-spf> -all`                                                                                | One record only. Use `-all` once every sender is listed.                                        |
| DKIM `<selector>._domainkey`    | As given by the provider (2048-bit)                                                                                 | Rotate the selector yearly.                                                                     |
| DMARC `TXT _dmarc`              | `v=DMARC1; p=none; rua=mailto:dmarc@<domain>; adkim=s; aspf=s` then `p=quarantine; pct=25` -> `p=reject; sp=reject` | Move up after 2-4 weeks of clean aggregate reports (use a free DMARC report reader).            |
| Parked / non-sending domains    | SPF `v=spf1 -all`, DMARC `v=DMARC1; p=reject`, null MX `0 .`                                                        | Stops spoofing of look-alike or unused names.                                                   |
| MTA-STS `TXT _mta-sts` + policy | `v=STSv1; id=<date>` and `https://mta-sts.<domain>/.well-known/mta-sts.txt` (`mode: enforce`, your MX, `max_age`)   | Protects **inbound** mail (e.g. security@ / privacy@). Only if you receive mail on this domain. |
| TLS-RPT `TXT _smtp._tls`        | `v=TLSRPTv1; rua=mailto:tls-reports@<domain>`                                                                       | Reports of failed TLS to your MX.                                                               |
| BIMI                            | optional (needs DMARC enforcement)                                                                                  | Brand logo in inboxes; not security-critical.                                                   |

- [ ] **Vulnerability contact works**: `SECURITY.md` and the legal pages use `security@cash.ew`, `privacy@cash.ew`, `support@cash.ew`. **`.ew` is not a real top-level domain**: those mailboxes cannot receive mail. Create real addresses on your own domain, update `SECURITY.md`, `frontend/src/features/legal/company.ts`, and publish `/.well-known/security.txt` (section G).
- [ ] The support address compiled into the product (`shared/src/support.ts`: `support@cajusub.com.br`) belongs to a different domain than the product: confirm you own it, or change it.
- [ ] **E-mail provider**: 2FA on; API key / SMTP credential scoped to **sending only** (Resend "Sending access"; Postmark server token; SES IAM user restricted to `ses:SendRawEmail`), domain-restricted if offered; use a **sub-domain** for transactional mail (e.g. `mail.<domain>`) to isolate reputation; turn on bounce/complaint notifications; production access approved.

## E. Stripe / processor (owner)

2FA with a security key; **restricted API keys** limited to what the code calls; webhook endpoints per mode with their own signing secrets; Developers > API keys > IP restriction if offered; alerts for new keys/team members; rotate per [`key-rotation.md`](key-rotation.md) section 3. Keys saved in the staff console are encrypted in the database with `ENCRYPTION_KEY`: protect that key accordingly.

## F. Edits to existing files (status)

> **Done in the repository** (ADR-0025, `docs/security.md` §16): F1 partly, F2, F3, F4, F5, F6, F7 and G. What is left is below as **owner actions**, because it needs a dashboard.
>
> | Item                                                                                                 | Status                                                                                                                                                    |
> | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | `ci.yml`: `persist-credentials: false`, `node-version-file`, `ci-ok` aggregate job, dated audit gate | done                                                                                                                                                      |
> | `ci.yml`: pin every action to a full SHA (`npx pinact run`), Trivy image scan                        | **owner / developer with GitHub access**: it needs the GitHub API to resolve SHAs, which was not available while this was written                         |
> | `dependabot.yml`: Docker ecosystem + cooldown                                                        | done                                                                                                                                                      |
> | `render.yaml`: `checksPass`, previews off, `--ignore-scripts`, Node 22.23.5, `UV_THREADPOOL_SIZE`    | done in the file. **The live service was created through the API, not from this Blueprint: change the same settings in the dashboard (below).**           |
> | `Dockerfile`: digest pin, `--ignore-scripts`, no `npm` / `yarn` in the runtime stage                 | done                                                                                                                                                      |
> | `.npmrc`                                                                                             | done (without `ignore-scripts`: the embedded PostgreSQL of the tests needs its postinstall step)                                                          |
> | `check-secrets.mjs` patterns                                                                         | done                                                                                                                                                      |
> | `admin:create` / `admin:reset` in production                                                         | done: `node backend/dist/admin-create.js` (tsup entries)                                                                                                  |
> | `SECURITY.md`, `security.txt`                                                                        | done (interim contact = the support address; set `SECURITY_CONTACT` when you have a real security mailbox)                                                |
> | Dependencies: `@fastify/static` 10.x, vitest 3 (backend), `pino-pretty` as a dev dependency          | done in `package.json` and `package-lock.json`; **run `npm ci` once** to refresh `node_modules`                                                           |
> | `zod` GHSA-mrhx-c7xc-m3w5 (no 3.x fix)                                                               | **accepted until 2027-02-12** in `.audit-allowlist.json` with the body guard as mitigation; plan the zod 4 migration before that date or renew on purpose |

### Owner actions for the live Render service (Dashboard › the service)

1. **Settings › Build & Deploy › Auto-Deploy**: _After CI Checks Pass_ (needs the GitHub checks to run; require the check named `ci-ok`). **Check that CI is green first**, otherwise the next push will wait for ever.
2. **Settings › Build & Deploy › Build Command**: `npm ci --include=dev --ignore-scripts && npm run build && npm prune --omit=dev --ignore-scripts`.
3. **Environment**: `NODE_VERSION` = `22.23.5`; add `UV_THREADPOOL_SIZE` = `12`; when you have fixed office / VPN addresses add `ADMIN_ALLOWED_IPS` and then `STRICT_ADMIN_NETWORK` = `true`; if the staff console is meant to be open, add `ADMIN_ALLOW_ANY_IP` = `true` to silence the startup warning.
4. **Settings › Pull Request Previews**: Off.
5. After deploying, check the log for the line _"SECURITY: ADMIN_ALLOWED_IPS is not set…"_ (it should be gone once you did 3) and open `/.well-known/security.txt`.

**1. `.github/workflows/ci.yml`**

- Pin every action to a full SHA: `npx pinact run` (or `npx pin-github-action .github/workflows/ci.yml`), same for the new workflows; Dependabot's `github-actions` ecosystem then proposes SHA bumps.
- Add `with: { persist-credentials: false }` to every `actions/checkout`, and `node-version-file: .nvmrc` to `setup-node`.
- Add a final job that depends on all others, e.g. `ci-ok: { needs: [verify, audit, deploy-check], if: always(), steps: [run: test "${{ contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled') }}" = false] }`, and make **that** the required check (and the one Render waits for).
- Scan the image: after `docker build -t cashew:ci .` add `aquasecurity/trivy-action` with `image-ref: cashew:ci`, `severity: HIGH,CRITICAL`, `exit-code: 1`, `ignore-unfixed: true`.
- The `audit` job used to be red (two high advisories in production dependencies, AUDIT-OPS-01): `@fastify/static` is now on the fixed major and the only accepted advisory is the dated `zod` exception. Never lower `--audit-level`.

**2. `.github/dependabot.yml`**: add the Docker ecosystem and a cooldown so a freshly published (possibly malicious) version is not proposed for a week; keep major bumps ungrouped.

```yaml
version: 2
updates:
  - package-ecosystem: npm
    directory: /
    schedule: { interval: weekly }
    open-pull-requests-limit: 10
    cooldown: { default-days: 7, semver-major-days: 14 }
    groups:
      minor-and-patch: { update-types: [minor, patch] }
  - package-ecosystem: github-actions
    directory: /
    schedule: { interval: weekly }
    cooldown: { default-days: 7 }
  - package-ecosystem: docker
    directory: /
    schedule: { interval: weekly }
```

(Security updates ignore the cooldown.) Also keep `NODE_VERSION` in `render.yaml` current by hand (Dependabot cannot see it).

**3. `render.yaml`**

- `autoDeployTrigger: checksPass`; add `previews: { generation: off }`.
- `NODE_VERSION`: bump to the **latest 22.x LTS patch** (`22.16.0` is from May 2025 and misses every later Node security release); do the same in the Dockerfile `ARG`. Consider Node 24 LTS after testing.
- `buildCommand: npm ci --include=dev --ignore-scripts && npm run build && npm prune --omit=dev --ignore-scripts`. Render injects **all** environment variables (including `ENCRYPTION_KEY`, `DATABASE_URL`) into the build, so a malicious install script of any dependency could read them. This audit verified that `npm ci --include=dev --ignore-scripts` followed by `npm run build` succeeds in a clean copy of the repository (frontend and backend bundles produced), and that no production dependency has an install script.
- `admin:create` / `admin:reset` need `tsx`, which `npm prune --omit=dev` removes: deployment.md step 8.6 and admin.md ("in a Render shell") **do not work**. Either compile those scripts into `backend/dist` (a second tsup entry) or document "run locally against the production database with the app role" (the supported path today).

**4. `Dockerfile`**: pin the base image by digest (`FROM node:22.<patch>-slim@sha256:<digest>`, refreshed by Dependabot's docker ecosystem); use `npm ci --ignore-scripts` in the `prod-deps` stage (safe: no production package needs a script); in the runtime stage remove the package manager nobody needs (`RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /opt/yarn-*`); add `--no-audit --no-fund` to installs; keep `USER node` and the exec-form `CMD`.

**5. Root `.npmrc` (new)**: `engine-strict=true`, `audit-level=high`, `fund=false`, and (after checking the dev scripts still work) `ignore-scripts=true`; add `save-exact=true` so new dependencies are pinned exactly (the lockfile already pins the installed versions).

**6. `scripts/check-secrets.mjs`**: it scans only the current tree, skips fixture paths for entropy/URL rules, and misses several formats (see AUDIT-OPS-06). Keep it as a fast local check, rely on **gitleaks** (new workflow) + GitHub push protection for the rest; add patterns for `sb_secret_`, `sbp_`, `rnd_`, `npm_`, `AIza`, `-----BEGIN OPENSSH`, and short human passwords inside connection URLs (drop the "looks random" requirement for `user:password@` URLs unless a placeholder word is present).

**7. `SECURITY.md`**: real address, `security.txt`, PGP key optional, safe-harbour sentence, link to GitHub private vulnerability reporting.

## G. `security.txt` (developers)

The web plugin serves only files from the build with `dotfiles: 'deny'`, so a file in `frontend/public/.well-known/` would **not** be served, and unknown paths with an extension return 404. Add an explicit route in `backend/src/plugins/web.ts`
(`GET /.well-known/security.txt` -> `text/plain; charset=utf-8`, `cache-control: no-cache`) with:

```
Contact: mailto:security@<your-domain>
Expires: 2027-11-14T00:00:00.000Z
Preferred-Languages: en, pt
Canonical: https://<app-domain>/.well-known/security.txt
Policy: https://github.com/<owner>/cashew-platform/security/policy
```

Renew `Expires` every 6-12 months (put it in the calendar).

## H. Other open items (backlog, from the audit)

- [ ] Penetration test by an independent party before live money (scope: web app, `/v1` API, staff console, webhooks, upload handling, Supabase/Render configuration). Prepare: a staging environment with test keys, test accounts for each role, the OpenAPI/`docs/api.md`, `docs/security.md`, a point of contact, and a rules-of-engagement document. Fix and retest critical/high findings.
- [ ] Data-subject rights (GDPR/LGPD): export and erasure/anonymisation flows do not exist; the append-only `audit_log` (ip, user agent) cannot be erased by design: decide a retention period and a pseudonymisation approach with your lawyer; write the retention schedule (KYC documents: legal minimum after the relationship ends, then delete; rejected KYC: short; `login_attempts`, `pending_registrations`: already short-lived).
- [ ] Breached-password check (HIBP k-anonymity), CAPTCHA / bot scoring on sign-up and sign-in, distributed rate limiting before a second instance.
- [ ] CSP violation reporting (`report-to`) to see attacks and regressions; consider `Cross-Origin-Embedder-Policy` and HSTS `preload` only if the apex domain is served by this app.
- [ ] Remove `backend/data/cashew.db` (old SQLite QA data, mode 644, git-ignored but sitting in the folder you zip and share) and keep `backend/data/` out of backups and archives sent to others.
- [ ] Sourcemaps: the **frontend** build has `sourcemap: false` (good); the backend bundle emits `server.js.map` (not served, but present on the Render disk and in the image): harmless, remove for a smaller image or keep for stack traces with `--enable-source-maps`.
