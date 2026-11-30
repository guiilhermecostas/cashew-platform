# Putting Cash.ew online (Supabase + Render)

> **For the owner, not for merchants.** This guide names the card processor and the hosting vendors. Do not copy it into the merchant documentation
> or the LLM kit (`frontend/public/llms*.txt`): merchants must never learn which processor sits behind Cash.ew.
> Portuguese version: [`deployment.pt-BR.md`](deployment.pt-BR.md).

You do not need to be technical. Everything below is "click here, paste that". Where a command is needed, it is written out in full and you copy it.
Allow **half a day** the first time (most of it is waiting for e-mail domain checks). If something does not look like this guide says, jump to
[section 10, Troubleshooting](#10-troubleshooting).

**How the finished system looks**

```
 Customer / merchant browser
          │  https://app.your-domain.com   (HTTPS, certificate handled by Render)
          ▼
 ┌─────────────────────────────  Render: ONE web service  ─────────────────────────────┐
 │  the website (built React app)  +  the API (/api, /v1, /webhooks)  +  /healthz /readyz │
 └───────┬───────────────────────────────┬───────────────────────────────┬─────────────┘
         │ SQL over TLS                  │ SMTP (STARTTLS)               │ HTTPS
         ▼                               ▼                               ▼
  Supabase Postgres               E-mail provider                  Card processor
  (all data, backups)             (Resend / Postmark / SES)        (Stripe, test mode first)
```

Why **one** service for the website and the API: the login cookie is locked to one exact address (`__Host-` and `SameSite=Strict`), so the site and the API
must live on the same address. That is also why there is no separate Vercel/Netlify site.

---

## 0. What you need

**Accounts** (all have a free way to start):

| What                                    | For                                         | Link                                              |
| --------------------------------------- | ------------------------------------------- | ------------------------------------------------- |
| GitHub                                  | holds the code (private)                    | github.com                                        |
| Supabase                                | the database                                | supabase.com                                      |
| Render                                  | runs the website + API                      | render.com                                        |
| An e-mail provider (pick one)           | sends the sign-up codes and notices         | resend.com / postmarkapp.com / aws.amazon.com/ses |
| A domain name (e.g. `cash.ew` or other) | your own address and your own e-mail sender | any registrar                                     |
| Stripe (later, test mode first)         | card payments                               | stripe.com                                        |

**On your computer:** Git, and Node 22 or newer with npm (only needed for two small commands: generating secrets and the first upload).
Check with `node -v` (must print `v22.13` or higher) and `git --version`.

**Rough monthly cost** (prices change: check each site before you commit; amounts are indicative, in USD):

| Service        | Free tier: what is the catch?                                                                                                                                  | What to pick for real customers                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Supabase       | Free: small database, **no backups**, the project is **paused after about a week without use**.                                                                | **Pro, about $25**: always on, daily backups (7 days). Point-in-time recovery is a paid add-on: worth it once money flows. |
| Render         | Free web service: **goes to sleep after 15 minutes** (the next visit waits ~1 minute), **has no disk** (uploaded KYC documents would be lost on every deploy). | **Starter, about $7** + **disk about $0.25/GB** (1 GB is plenty at the start). `render.yaml` already asks for this.        |
| E-mail         | Resend free: about 3,000 mails/month (100/day). Postmark: 100/month for testing. Amazon SES: pay per use (about $0.10 per 1,000) after a short approval.       | Any of them; Resend or Postmark are the easiest. Paid plans from about $15-20.                                             |
| Domain         | -                                                                                                                                                              | about $10-15 per year                                                                                                      |
| Card processor | No monthly fee; a percentage per payment (see Stripe's pricing).                                                                                               | -                                                                                                                          |

**Honest summary:** to _try_ the system you can run on free tiers (Render free + Supabase free), accepting sleep, no uploads that survive and no backups. For
**anything with real people**, use Render Starter + disk and Supabase Pro: about **$32 per month** plus e-mail and domain.

A note about the Render disk: a service that has a disk runs **one instance** and each new version restarts it (a few seconds of downtime). That is fine
to start. Later the document uploads can move to object storage and the disk can go (see `docs/security.md`, section 11).

---

## 1. Put the code on GitHub (private)

1. On github.com click **New repository**. Name it `cashew-platform`, choose **Private**, do **not** add a README. Click **Create**.
2. Open a terminal in the project folder (the one that contains `package.json` and `render.yaml`) and run, one line at a time:

```bash
git init -b main
git add -A
```

3. **Check that no secret is going up.** Both commands must show nothing about `.env` or `backend/data` in the "to be committed" list:

```bash
git status --ignored
npm run check:secrets
git ls-files | grep -E '(^|/)\.env($|\.)|/data/' | grep -v '\.env\.example'
```

- `git status --ignored` lists `backend/.env`, `backend/data/`, `node_modules/` and `frontend/dist/` under **"Ignored files"**: that is what we want.
- `npm run check:secrets` must end with `no secrets found`.
- the last command must print **nothing**. If it prints a file name, stop and ask for help before going on.

4. Make the first commit and upload it (replace `YOUR-USER`):

```bash
git commit -m "Initial commit"
git remote add origin https://github.com/YOUR-USER/cashew-platform.git
git push -u origin main
```

GitHub asks you to sign in (use a personal access token as the password if you are asked for a password; GitHub explains how on that page).

---

## 2. Create the database (Supabase)

1. On supabase.com: **New project**. Name `cashew`. **Region: East US (N. Virginia, `us-east-1`)**: it must be the same area as Render (this guide uses Render's **Virginia**). If the project already exists, keep its region: it cannot be moved. Choose a **strong database password**
   (let Supabase generate one) and save it in your password manager. Click **Create new project** and wait about 2 minutes.
2. **Turn off the Data API** (the app talks to the database directly; nobody should reach the data through Supabase's public API):
   **Project Settings > Data API** (called **API** in some versions) > switch **Enable Data API** off > Save.
3. **Create the database user the app will use, then the tables.** Open **SQL Editor > New query**.
   1. Open the file `database/app-role.sql` from the project on your computer in a text editor. Find the line marked `<<< CHANGE ME` and replace
      `CHANGE-ME-BEFORE-RUNNING` with a long random password (20+ characters; create one with `openssl rand -base64 36 | tr '+/' '-_' | tr -d '='`).
      **Write this password down**: it is the password of the app's database user (`cashew_app`), different from the Supabase project password.
   2. Paste the whole file into the SQL Editor and click **Run**. It must finish without an error. Then delete that query from the editor's history
      (the password is in it).
   3. Open a **new** query, paste the whole file `database/schema.sql` and click **Run**. It creates every table, with row-level security on, and is safe to run twice.
   4. Check: **Table Editor** now lists tables such as `accounts`, `users`, `payments`, `ledger_entries`, each with a "RLS enabled" badge.
      (Details, backups and restore: [`database/README.md`](../database/README.md).)
4. **Copy the connection string (the pooler one).** Click **Connect** (top bar) > **Transaction pooler** > copy the URI. It looks like:

```
postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:6543/postgres
```

Edit it in a text editor so that it becomes (three changes: the user, the password, and the ending):

```
postgresql://cashew_app.abcdefghijklmnop:THE-CASHEW_APP-PASSWORD@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require
```

- the user is `cashew_app.` + the same project code you see after `postgres.`;
- the password is the one you wrote in step 3.1 (if it has special characters such as `@` or `/`, use only letters, numbers, `-` and `_` to avoid trouble);
- add `?sslmode=require` at the end.
  Do **not** use the "Direct connection" string: it does not work from Render. This edited string is your **`DATABASE_URL`** (you paste it in step 4).

---

## 3. Generate the two permanent secrets

Run this once in the project folder:

```bash
npm run secrets:generate
```

It prints two lines, `ENCRYPTION_KEY=...` and `PASSWORD_PEPPER=...`. Nothing is saved on your computer. **Copy both into your password manager now.**

> **Never change them afterwards.** `ENCRYPTION_KEY` locks the identity-verification documents, payout wallet addresses and 2FA secrets: a new value makes all of them unreadable.
> `PASSWORD_PEPPER` is mixed into every password: a new value makes every password invalid. If you lose them, the data is gone. That is why Render is **not** allowed to
> generate them for you (it could regenerate them later): you create them once, here.

---

## 4. Create the service on Render

1. On render.com: **New > Blueprint**. Connect your GitHub account, allow access to the `cashew-platform` repository, select it. Render reads `render.yaml` and shows one
   web service named **cashew** (region **Virginia**, plan **Starter**, 1 GB disk).
   _To change region or plan, edit the lines `region:` / `plan:` in `render.yaml` before this step. The region cannot be changed later._
2. Render asks for the values that are not in the file. Fill them like this:

| Name                                               | What to paste                                                                                                                                                                                                   |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ORIGIN`                                       | The public address, `https://` + the name you will use, **no slash at the end**. For now: `https://cashew.onrender.com` (see the note below).                                                                   |
| `ENCRYPTION_KEY`                                   | From step 3.                                                                                                                                                                                                    |
| `PASSWORD_PEPPER`                                  | From step 3.                                                                                                                                                                                                    |
| `DATABASE_URL`                                     | The edited connection string from step 2.4.                                                                                                                                                                     |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | From step 6. If you have not set up e-mail yet, put temporary words now and fix them in step 6: the service will report "not ready" until e-mail works, **which is intended** (sign-up cannot work without it). |

_Note on `APP_ORIGIN`:_ Render gives the service the address `https://<name>.onrender.com`. If `cashew` is already taken, Render adds letters (for example
`cashew-x7k2.onrender.com`). After the service exists, copy its real address from the top of the page; if it differs from what you typed, open **Environment**, fix `APP_ORIGIN`, **Save**: Render redeploys by itself. 3. Click **Apply**. The first build takes about **5-10 minutes**. Open the service > **Logs** and watch. A healthy start prints, near the end, lines such as:
`payment gateways`, `mail transport verified`, `Server listening at http://0.0.0.0:10000`. 4. **Check it:** open `https://<your-address>/readyz` in the browser. You must see:
`{"status":"ok","checks":{"database":"ok","mail":"ok","migrations":"ok"}}`. Then open the address itself: the Cash.ew login page appears.

- `database: fail` -> the `DATABASE_URL` is wrong (user, password, `?sslmode=require`, pooler address).
- `migrations: pending` -> step 2.3 (`schema.sql`) was not run.
- `mail: failing` -> step 6 is not finished or an SMTP value is wrong (the Logs say which kind of problem, never the secret).

5. **Check that Render's proxy is counted correctly** (`TRUST_PROXY=1`). The app limits requests per visitor IP, so it must see the real IP, and it must not believe an IP that a visitor makes up.
   1. On your phone (mobile data, not your Wi-Fi) open `https://<your-address>/api/health`.
   2. In Render > **Logs** find the newest line with `"url":"/api/health"`. Its `remoteAddress` must be **your phone's public IP** (search "what is my IP" on the phone to compare).
   3. On your computer run `curl -s -o /dev/null -H "X-Forwarded-For: 9.9.9.9" https://<your-address>/api/health` and look at the new log line: `remoteAddress` must **not** be `9.9.9.9`.
   - If `remoteAddress` is a strange address that is the same for everyone (for example starting `10.`, `172.` or `104.`), set `TRUST_PROXY` to `2` in **Environment**, save, and repeat.
   - Do not use `true`: it believes whatever the visitor sends.
6. Optional, recommended: in **Settings > Health Checks** confirm the path is `/readyz`.

---

## 5. Your own domain and HTTPS

1. Render > your service > **Settings > Custom Domains > Add Custom Domain**, enter e.g. `app.your-domain.com`.
2. At your domain registrar, add the DNS record Render shows (for a name like `app`, a **CNAME** pointing to `cashew.onrender.com`). Click **Verify** in Render.
   Render issues the **HTTPS certificate automatically** (a few minutes).
3. Open **Environment**, change **`APP_ORIGIN`** to `https://app.your-domain.com` (exactly as people will type it, no slash, no `www` unless you use `www`), **Save**. Render redeploys.
4. From now on use only that address. (The `onrender.com` address keeps answering, but sign-in only works on the address in `APP_ORIGIN`.)
5. Tell your e-mail provider and Stripe about the new address where needed (steps 6 and 7).

---

## 6. E-mail that really arrives (SMTP, SPF, DKIM, DMARC)

Cash.ew sends the 6-digit sign-up code, payout-wallet codes, withdrawal notices and security notices. It uses **SMTP**, so any of the three providers below works. You need **a sender address on your own domain**,
for example `no-reply@your-domain.com`, written in `MAIL_FROM` as `Cash.ew <no-reply@your-domain.com>`.

**What the three DNS records are, in one line each** (the provider shows you the exact values; you add them at your domain registrar):

| Record    | Plain meaning                                                                 | Example (name -> value)                                                                                    |
| --------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **SPF**   | "These servers may send mail for my domain."                                  | `your-domain.com` TXT `v=spf1 include:PROVIDER ~all` (only **one** SPF record per name: merge `include:`s) |
| **DKIM**  | A signature on every mail that proves it was not altered and is really yours. | provider gives a TXT or CNAME such as `selector._domainkey.your-domain.com`                                |
| **DMARC** | "If SPF/DKIM fail, do this, and send me reports."                             | `_dmarc.your-domain.com` TXT `v=DMARC1; p=none; rua=mailto:dmarc@your-domain.com` (start with `p=none`)    |

Start DMARC with `p=none` (only report). After 2-4 weeks of clean reports change it to `p=quarantine`, later `p=reject`. Wait for the provider to show your domain as **Verified** before testing.

In every provider the three Render values are: `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, plus `MAIL_FROM`. Keep `SMTP_PORT` `587` and `SMTP_SECURE` `false` (or `465` and `true`); the connection is always encrypted and the certificate is always checked.

### Resend

1. resend.com > **Domains > Add Domain** (choose the EU region if offered). Add the DNS records it lists (SPF and DKIM; they are on a `send.` sub-name and `resend._domainkey`). Click **Verify**.
2. **API Keys > Create API Key** with "Sending access". Copy it (it starts with `re_`).
3. Render values: `SMTP_HOST` = `smtp.resend.com`, `SMTP_USER` = `resend`, `SMTP_PASS` = the API key, `MAIL_FROM` = `Cash.ew <no-reply@your-domain.com>`.

### Postmark

1. postmarkapp.com > create a **Server** > **Sender Signatures > Add Domain**. Add the **DKIM** TXT record and the **Return-Path** CNAME it shows (`pm-bounces` -> `pm.mtasv.net`). Click **Verify**.
2. New accounts start in "test" mode: ask Postmark to **approve the account** (a short form) so it can mail real customers.
3. Server > **API Tokens**: copy the **Server API token**.
4. Render values: `SMTP_HOST` = `smtp.postmarkapp.com`, `SMTP_USER` = the token, `SMTP_PASS` = the **same** token, `MAIL_FROM` = an address on the verified domain.

### Amazon SES

1. In the AWS console choose the region (for example **Europe (Frankfurt)**). **SES > Verified identities > Create identity > Domain**, enable **Easy DKIM**: add the three CNAME records it shows. Optionally set a **custom MAIL FROM domain** (an MX and a TXT record) so SPF aligns with your domain.
2. A new SES account is in the **sandbox** (it only sends to verified addresses): **Request production access** (short form, usually answered within a day).
3. **SMTP settings > Create SMTP credentials**. Save the user name and password it shows once. (They are **not** your normal AWS keys.)
4. Render values: `SMTP_HOST` = `email-smtp.eu-central-1.amazonaws.com` (same region as step 1), `SMTP_USER`/`SMTP_PASS` = the SMTP credentials, `MAIL_FROM` = an address on the verified domain.

**Put the values in Render:** service > **Environment**: edit `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` > **Save**. Render redeploys. When `/readyz` shows `"mail":"ok"` the SMTP login works.

**Test that mail really arrives and is trusted (deliverability):**

1. Go to **mail-tester.com**: it shows a one-time address. Sign up on your Cash.ew with **that** address (the 6-digit code mail is sent to it), then press "Then check your score". Aim for **9/10 or better**; it tells you what to fix (SPF, DKIM, DMARC, content).
2. Sign up with your own Gmail address. Open the mail > **three dots > Show original**: `SPF`, `DKIM` and `DMARC` must all say **PASS**.
3. Optional: register the domain in **Google Postmaster Tools** to watch reputation.

---

## 7. The card processor (Stripe): test keys first

Without Stripe keys the app uses a built-in **sandbox** (simulated payments): good for a first look. To test real card flows in Stripe's **test mode** (no real money):

> **Configure the keys in the staff console, not in Render:** sign in to `/admin`, open **Administration › Acquirer** and follow [`acquirer.md`](acquirer.md). The keys are verified with Stripe, stored encrypted and used at once; every change asks for your authenticator code. The `STRIPE_*` variables below still work as a legacy fallback.

1. Stripe Dashboard, switch to **Test mode**. **Developers > API keys**: copy the **Secret key** (`sk_test_...`) and the **Publishable key** (`pk_test_...`).
2. **Developers > Webhooks > Add endpoint**. URL: `https://app.your-domain.com/webhooks/stripe/test`. Events: `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.succeeded`, `charge.refunded`. Save, then **reveal the Signing secret** (`whsec_...`).
3. Paste the three keys in **Acquirer › Stripe › Test › Configure keys** (or, the legacy way, add `STRIPE_TEST_SECRET_KEY`, `STRIPE_TEST_PUBLISHABLE_KEY` and `STRIPE_TEST_WEBHOOK_SECRET` in Render > **Environment**).
4. Test with Stripe's test card `4242 4242 4242 4242`, any future date, any CVC. The payment must appear in the dashboard.

**Live mode (real money) is a separate decision.** Before using `STRIPE_LIVE_*`: a platform that processes payments for **many merchants** through one Stripe account normally needs **Stripe Connect** or Stripe's explicit approval,
and withdrawals are **USDT sent by hand by staff** today (no automated sender). Resolve both with Stripe and legal advice first: see [`security.md`](security.md) section 11 and [`payments.md`](payments.md). The live webhook endpoint is `https://app.your-domain.com/webhooks/stripe/live`.

---

## 8. First run: check everything works

1. Open `https://app.your-domain.com`, click **Create account**, fill the form with **your real e-mail**. The **6-digit code** must arrive in your inbox within a minute. Enter it: you land on the dashboard.
2. **Turn on two-factor authentication**: **Settings > Security**, scan the QR code with an authenticator app, save the backup codes somewhere safe.
3. Make a **test payment end to end**: **Developers > API keys > Create key** (in Test mode). Create a payment link (**Payments > Create payment link**, or the API example in the Developers page), open the link, pay (with the sandbox button or the Stripe test card), and see the payment on **Payments** and the balance on **Home**.
4. Sign out and sign in again.
5. In Render > **Logs** make sure there are no red `error` lines.
6. **Create the first administrator for the staff console** (`/admin`, [`admin.md`](admin.md)). In Render > your service > **Shell** (or locally, with `backend/.env` pointing at this database) run
   `npm run admin:create -- --email you@your-company.com --name "Your Name" --role admin` (from your computer) or, in the Render shell, `node backend/dist/admin-create.js --email you@your-company.com --name "Your Name" --role admin` (the service has no `tsx`). It prints a temporary password and an authenticator key **once**: add the key to an authenticator app,
   open `https://app.your-domain.com/admin`, sign in, choose a new password. Then add `ADMIN_ALLOWED_IPS` (your office / VPN addresses) in Render > Environment.

---

## 9. Go-live checklist (before real customers or real money)

Nothing here is optional for a payments business. Tick each one.

- [ ] **Legal texts and company data.** `frontend/src/features/legal/company.ts` still contains **placeholders** (company name, address, registration number, e-mails, governing law). Replace them with the real data, then have a lawyer review the Terms and the Privacy Policy (GDPR for EU customers). Commit and push (Render redeploys).
- [ ] **E-mail is real and trusted:** SPF, DKIM and DMARC pass (step 6), mail-tester score 9/10 or more, `/readyz` shows `"mail":"ok"`. Move DMARC from `p=none` to `p=quarantine` after clean reports.
- [ ] **Backups.** Supabase **Pro** (daily backups) and consider the **Point-in-Time Recovery** add-on. Render disk snapshots are taken daily (check in the disk settings). Do a **restore drill** once ([`database/README.md`](../database/README.md)). Keep `ENCRYPTION_KEY` and `PASSWORD_PEPPER` in two safe places.
- [ ] **Monitoring.** Create a free monitor (UptimeRobot, Better Stack...) on `https://app.your-domain.com/readyz` that alerts you by e-mail/SMS when it is not 200. Turn on Render's failure notifications (Account Settings > Notifications).
- [ ] **Logs.** Render keeps recent logs; for longer retention and search add a **Log Stream** (Render Workspace Settings > Log Streams: Better Stack, Datadog, Papertrail...). Logs contain no passwords, codes, tokens or full e-mail addresses.
- [ ] **KYC and payouts.** Identity verifications and payout accounts are reviewed in the **staff console** (`/admin`, [`admin.md`](admin.md)): create the administrators, set `ADMIN_ALLOWED_IPS`, agree who reviews and by which criteria. Withdrawals are paid in USDT by staff from a company wallet (`docs/payments.md`, "Withdrawals"): fund that wallet, decide who processes the desk, and **set the EUR→USD and BRL→USD rates in Admin > Payout settings** before anyone withdraws from a euro or real balance.
- [ ] **Card processor approval** for live mode (Connect or equivalent), then the `STRIPE_LIVE_*` keys and the live webhook.
- [ ] **Paid plans** for Render (Starter or higher) and Supabase (Pro). Free tiers sleep, pause and have no backups.
- [ ] **Security items still open** in `docs/security.md` section 11 (breached-password check, a penetration test, object storage for uploads, ...). Read that list and decide.
- [ ] **Two-factor authentication on every account** that can reach GitHub, Render, Supabase, Stripe, the e-mail provider and the domain registrar.

**Rotating secrets** (do it on a schedule, and immediately after a suspected leak):

| Secret                              | How                                                                                                                                                             |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SMTP password / API key             | Create a new one at the provider, put it in Render `SMTP_PASS` (and `SMTP_USER` if it changes), wait for the deploy and `"mail":"ok"`, then delete the old one. |
| Database (app) password             | Supabase SQL Editor: `ALTER ROLE cashew_app WITH PASSWORD 'new-long-password';`, then update `DATABASE_URL` in Render at once (a minute of errors is normal).   |
| Stripe keys / webhook               | Roll them in Stripe, then update the variables in Render together.                                                                                              |
| `ENCRYPTION_KEY`, `PASSWORD_PEPPER` | **Do not just replace them.** Follow the runbook in [`security.md`](security.md) section 9 (re-encryption / forced password reset).                             |

**If something goes wrong (incident basics):** (1) stay calm and write down the time and what you see; (2) to stop traffic, Render > **Suspend Service**; (3) rotate the secret that may have leaked
(table above) and sign everyone out (see `security.md` section 9); (4) read **Logs** and the audit log for what happened; (5) personal data involved? In the EU you normally must tell the data-protection
authority within **72 hours** and the people affected without delay (ask your lawyer); (6) after the fix, write down what happened and what changes.

---

## 10. Troubleshooting

**The service did not start.** Render > **Logs**. The app prints every configuration problem at once, never a secret value.

| You see                                                                                      | It means / do this                                                                                                                     |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `Invalid environment configuration:` + a list `• NAME: ...`                                  | Fix every listed variable in Render > Environment, Save. The list names what is wrong (missing, not `https://`, placeholder, ...).     |
| `DATABASE_URL: must connect as the least-privilege role cashew_app ...`                      | You used the `postgres` user. Use `cashew_app.<project-code>` (step 2.4).                                                              |
| `DATABASE_URL: ... direct (IPv6-only) Supabase host ...`                                     | Use the **pooler** string (`aws-0-...pooler.supabase.com`, port 6543), not "Direct connection".                                        |
| `The database schema is not up to date`                                                      | Run `database/schema.sql` in the Supabase SQL Editor (step 2.3).                                                                       |
| `Cash.ew could not start: ... password authentication failed` / `ECONNREFUSED` / `ENOTFOUND` | Wrong password/host in `DATABASE_URL`. Check the user (`cashew_app.<code>`), the password (no special characters), `?sslmode=require`. |
| `The web app was not found`                                                                  | The build did not produce `frontend/dist`: open the **build** log (Events > the failed deploy) and read the first error.               |
| `MAIL_DRIVER: must be smtp in production`, `SMTP_HOST: required ...`                         | Step 6 values missing in Render.                                                                                                       |
| Build: `vite: not found` / `tsup: not found`                                                 | `buildCommand` must keep `npm ci --include=dev` (Render sets NODE_ENV=production, which skips build tools otherwise).                  |
| Build killed / out of memory                                                                 | Temporarily choose a bigger plan for the build, or retry; then go back.                                                                |

**`/readyz` is 503.** The JSON shows which check: `database: fail` (connection string), `migrations: pending` (run `schema.sql`), `mail: failing` (SMTP). Render keeps the previous version running until the new one is ready, so a bad deploy does not take the site down.

**The sign-up code e-mail does not arrive.**

1. `/readyz` must say `"mail":"ok"`. If `failing`: check `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`; the Logs say `auth` (wrong credentials), `tls` (wrong port/`SMTP_SECURE`), `connect`/`dns` (wrong host).
2. Look in the Logs for `mail sent` (delivered to the provider) or `mail delivery failed` with a category.
3. Provider accepted it but it is not in the inbox: check **Spam**, then the provider's activity log, then SPF/DKIM/DMARC (step 6). New SES accounts in the sandbox only send to verified addresses. New Postmark accounts must be approved.
4. `MAIL_FROM` must be an address on the **verified** domain.

**I can sign up but sign-in does not stick / "origin not allowed" / I am logged out at once.**

- `APP_ORIGIN` must be **exactly** the address in the browser bar: `https://`, same host (`app.` vs `www.`), no slash at the end, no port. Fix it in Environment.
- Cookies need HTTPS; use the `https://` address. Do not open the site from an `http://` link.

**502 / "Bad Gateway" / "Service unavailable".** The service is starting (wait a minute), crashed (Logs), or is on the **free plan and asleep** (the first request wakes it, ~1 minute). Never set `PORT` yourself, and keep `HOST=0.0.0.0` (both are already right in `render.yaml`).

**Everybody gets "Too many requests".** `TRUST_PROXY` is too low: all visitors look like one IP. Re-do step 4.5.

**The uploaded documents disappeared after a deploy.** The service has no persistent disk (free plan) or `UPLOAD_DIR` is not on the disk. On Starter with the disk from `render.yaml`, `UPLOAD_DIR=/var/data/uploads` survives deploys.

---

## Changing region later

The service runs in Render's **Virginia** region because the Supabase project is in AWS `us-east-1` (N. Virginia): the API makes several database round trips per request, so keeping both in one area matters.
Customers in Europe pay roughly **90-100 ms** of extra network latency per request (the page itself is cached; the API calls are what you feel). To move closer to Europe later:
create a new Supabase project in the EU region (run `database/app-role.sql` and `database/schema.sql` there), copy the data with `pg_dump` / `pg_restore` (`database/README.md`, "Backup and restore"),
change `region:` in `render.yaml` (a Render region cannot be changed on an existing service: create the service again and move the disk contents), and point `DATABASE_URL` at the new pooler host.
The project reference and the pooler host are never written in files of this repository: they are environment variables set in Render.

## Running somewhere else (Docker, Fly.io, Railway, your own server)

The repository contains a `Dockerfile` (multi-stage, unprivileged user, health check) that runs the same single service on any container host.

```bash
docker build -t cashew .
docker run --init -p 10000:10000 --env-file prod.env -v cashew-data:/var/data cashew
```

`prod.env` holds the same variables as `render.yaml` (see `backend/.env.example`); never put it in git. Notes: set `TRUST_PROXY` to the number of proxies in front of the container (Fly.io: `1`, Railway: `1`; check their docs),
mount a persistent volume on `/var/data` (encrypted uploads), use `/healthz` for container health and `/readyz` for the load balancer, give it 10-30 seconds to shut down (the app drains requests on `SIGTERM`).
Run behind HTTPS only. The database stays Supabase (use its pooler address), and e-mail stays SMTP.

---

## How this was verified, and what is not covered

- `npm run build` plus `npm run smoke:prod` start the **built server in production mode** (real SMTP mailer against a local fake mail server, Postgres with TLS, an HTTPS front proxy like Render's) and drive Chrome through sign-up with the e-mailed code, sign-in, dashboard, every Developers tab, a sandbox payment and sign-out, failing on any Content-Security-Policy violation or console error. The same runs in GitHub Actions (`deploy-check`).
- Not covered by automated checks: the real Render, Supabase, e-mail provider and Stripe accounts (they need your credentials), Stripe's hosted card fields (they load from Stripe's servers), and real e-mail deliverability (step 6 tests it).

> **Campaigns and e-mail quota.** The e-mail provider limits how many messages you can send (Resend free: about 100 a day, and only to the account owner until a sending domain is verified). E-mail campaigns ([marketing.md](marketing.md)) need a verified domain and a daily limit under your quota (Marketing › Sending limits).
