# Staff console (`/admin`) — operator guide

The staff console is where Cash.ew staff see merchants and sales, review identity verifications and approve payout accounts. It lives at **`https://<your-app>/admin`** (same site as the dashboard,
separate sign-in). Design and reasons: [ADR-0014](adr/0014-staff-console.md). API: [`api.md`](api.md#staff-console-apiadmin). Controls: [`security.md`](security.md) section 12.

## Roles

| Role       | Can                                                                                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `support`  | Read the overview, merchants (incl. their payout accounts and recent activity), payments across all merchants, payout accounts. Cannot decide anything.    |
| `reviewer` | Everything `support` can, plus open verification applications (decrypted details, documents) and **approve / reject** verifications and payout accounts.   |
| `admin`    | Everything `reviewer` can, plus the **audit trail** and the **team** page (disable / enable staff). Keep this to as few people as possible (two is ideal). |

## 1. Create the first administrator

There is no sign-up. An operator creates staff with the command line, against the production database (it needs `DATABASE_URL`, `ENCRYPTION_KEY` and `PASSWORD_PEPPER`, the same values as the server).

```bash
# locally, with backend/.env pointing at the production database (the application role is enough)…
npm run admin:create -- --email you@your-company.com --name "Your Name" --role admin
# …or in a Render shell (Render > the service > Shell), where the environment is already set:
npm run admin:create -- --email you@your-company.com --name "Your Name" --role admin
```

It prints, **once**: a temporary password, the authenticator secret (Base32) and the `otpauth://` URI. Nothing else stores them in clear text; there are no secret command-line arguments (so none lands in the
shell history). Then:

1. Add the secret (or the URI as a QR code) to an authenticator app (it appears as **Cash.ew Staff**).
2. Open `/admin`, sign in with the e-mail, the temporary password and a code.
3. You are asked to choose a **new password** (12+ characters, not a common one) and enter a **new** code (the one from sign-in is spent: wait for the next 30-second code).
4. Clear the terminal. Pass credentials to other people only over a private channel, never e-mail.

More people: the same command with their e-mail and role. `npm run admin:create` refuses an e-mail that already exists.

## 2. Day to day

**Verifications** (`reviewer`, `admin`). The queue lists applications waiting for review, oldest first. Open one to read the declared details and the documents (downloads are attachments). Opening an
application and each document is written to the audit trail with your staff id. Then **Approve** or **Reject**:

- both ask for an authenticator code if you have not entered one in the last 5 minutes;
- **Reject** needs a reason: the merchant reads it, so keep it factual and free of internal notes (max 300 characters). The merchant can fix the application and submit again;
- approving also approves the payout account(s) the merchant added in the verification wizard, and e-mails the merchant;
- another reviewer may have decided first: you then see "only an application that is under review can be decided" and nothing changes.

**Payout accounts** (`support` can read; `reviewer`, `admin` decide). The queue lists accounts added in Settings > Payouts, oldest first, with the holder name and the **masked** account (the full
bank details are never shown). Check that the holder matches the verified business. Approve or reject (a reason is required and shown to the merchant). An account can only be approved for a business
whose verification is **approved**. A rejected account frees the currency, so the merchant can add another.

**Merchants and payments.** Search merchants by e-mail, name or account id. A merchant page shows the owner, users, payout accounts, live volume and ledger balance per currency, recent payments and the
latest security-relevant events (type, time, IP). **Payments** lists sales across all merchants (live by default), filterable by status, currency, date range and merchant, and searchable by payment id,
customer e-mail, merchant e-mail or account id.

**Audit trail** (`admin`). Filter by event type (`admin.` shows everything staff did) or by merchant. Staff events: `admin.login.success|failed|challenge`, `admin.mfa.failed`, `admin.step_up`,
`admin.password.changed`, `admin.kyc.details_viewed`, `admin.kyc.document_viewed`, `admin.kyc.approved|rejected`, `admin.payout_account.approved|rejected`, `admin.staff.created|reset|disabled|enabled`.
Entries name the staff id, never an e-mail address or a secret. The trail is a hash chain and cannot be edited.

**Team** (`admin`). Disable a member who leaves (their sessions end at once) or enable them again. You cannot disable yourself or the last active admin.

## 3. Lost device or password

An operator runs `npm run admin:reset -- --email person@your-company.com`: new temporary password and a new authenticator secret, every session of that person is signed out, they must set a new password.
A disabled member is reset first by enabling them in the Team page.

## 4. Restrict where it can be used (recommended)

Set `ADMIN_ALLOWED_IPS` on the server to the fixed addresses of your office or VPN (comma-separated IPs or CIDR ranges, IPv4 or IPv6), for example `203.0.113.7, 198.51.100.0/24`. Every other address then gets a
plain 404 from `/api/admin`, so the console does not even reveal that it exists. `TRUST_PROXY` must be correct (on Render: `1`), otherwise the server sees the proxy's address, not the visitor's. Keep a way
to change the variable that does not depend on being inside the allowed network.

## 5. Limits worth knowing

- Sessions end after 15 minutes without use and after 8 hours; decisions need a code from the last 5 minutes.
- Five wrong passwords or codes lock that e-mail address for 15 minutes (doubling), exactly like merchants.
- A TOTP code can be used once: signing in and then immediately changing the password or deciding needs the **next** code.
- Not in the console yet: suspending a merchant, refunds, payouts, inviting people by e-mail (see ADR-0014).
