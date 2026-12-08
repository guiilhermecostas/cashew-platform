# Staff console (`/admin`) — operator guide

The staff console is where Cash.ew staff see merchants and sales, review identity verifications, approve payout wallets and process USDT withdrawals. It lives at **`https://<your-app>/admin`** (same site as the dashboard,
separate sign-in). Design and reasons: [ADR-0014](adr/0014-staff-console.md), invitations and permissions [ADR-0023](adr/0023-staff-invitations-and-permissions.md). API: [`api.md`](api.md#staff-console-apiadmin). Controls: [`security.md`](security.md) section 12.

The console can be used in English or Português (Brasil): the language chip beside your name in the account menu (top right, or at the bottom of the sidebar) switches it, like in the dashboard.

## Access: permissions, presets and full access

What a person can do in the console is a **list of permissions** chosen when they are invited (and changeable later). There is no fixed role to pick: the old names are now just shortcuts and labels
([ADR-0023](adr/0023-staff-invitations-and-permissions.md)). A permission that needs another one brings it along (for example approving wallets also lets you see wallets and merchants).

| Area                        | Permission                                                    | Lets the person                                                                                                   |
| --------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Merchants                   | `merchants:read` · `merchants:block`                          | See merchants and the **Overview** · block / unblock a merchant                                                   |
| Payments                    | `payments:read`                                               | See every payment                                                                                                 |
| Verifications               | `kyc:review`                                                  | Open applications and documents, approve or reject                                                                |
| Payout wallets              | `payout_accounts:read` · `…:review`                           | See wallets · approve or reject them                                                                              |
| Withdrawals                 | `payouts:read` · `payouts:process` · `payout_settings:manage` | See the queue · start, complete or fail a withdrawal and see the address · change the fee, limits, rate and terms |
| Fees                        | `fees:read` · `fees:manage`                                   | See fees and pricing · change them                                                                                |
| Acquirer                    | `acquirer:read` · `acquirer:manage`                           | See which provider keys exist (masked) · change them                                                              |
| Notifications and marketing | `notifications:manage` · `marketing:manage`                   | Send in-app notifications · run e-mail campaigns and their limits                                                 |
| Audit log                   | `audit:read`                                                  | Read the audit trail                                                                                              |
| Team                        | `staff:manage`                                                | Invite people, change access, reset a sign-in, disable and enable accounts                                        |

**Presets** (shortcuts in the invitation window; you can still tick or untick anything): **Support** (look things up, change nothing), **Reviewer** (verifications, wallets, withdrawals, blocking),
**Finance** (payments, withdrawals and their settings), **Marketing** (notifications and campaigns) and **Full access**.

**Full access** is what you get by ticking **every** permission (or choosing that preset). It also covers any permission added in a later release. Because it includes moving money, fees, the provider
keys and the team, it asks you to type `FULL ACCESS`. Keep it to as few people as possible (two is ideal).

**Nobody can give what they do not have.** You can invite, edit, resend, revoke, disable or enable only people whose access is within yours; the permissions you do not hold are shown but not selectable. You
cannot change your own access, and the last person with full access cannot be disabled or reduced.

The menu, the start page and the buttons follow the access: someone without the Merchants permission lands on the first section they can use, and a section they cannot use is not in their menu.
The server checks everything again, whatever the browser shows.

## 1. Create the first administrator

There is no sign-up. An operator creates staff with the command line, against the production database (it needs `DATABASE_URL`, `ENCRYPTION_KEY` and `PASSWORD_PEPPER`, the same values as the server).

```bash
# locally, with backend/.env pointing at the production database (the application role is enough)…
npm run admin:create -- --email you@your-company.com --name "Your Name" --role admin
# …or in a Render shell (Render > the service > Shell), where the environment is already set. The service has no dev tools (`tsx`), so run the compiled tool:
node backend/dist/admin-create.js --email you@your-company.com --name "Your Name" --role admin
```

`node backend/dist/admin-reset.js --email …` is the compiled twin of `npm run admin:reset`. Both also clear every sign-in lockout of that address.

It prints, **once**: a temporary password, the authenticator secret (Base32) and the `otpauth://` URI. Nothing else stores them in clear text; there are no secret command-line arguments (so none lands in the
shell history). Then:

1. Add the secret (or the URI as a QR code) to an authenticator app (it appears as **Cash.ew Staff**).
2. Open `/admin`, sign in with the e-mail, the temporary password and a code.
3. You are asked to choose a **new password** (12+ characters, not a common one) and enter a **new** code (the one from sign-in is spent: wait for the next 30-second code).
4. Clear the terminal. Pass credentials to other people only over a private channel, never e-mail.

More people are normally invited from the console (below). The command is for the first administrator and for recovery; it takes `--role support|reviewer|admin` **or** `--permissions merchants:read,payments:read,…` (exactly one of the two). It refuses an e-mail that already exists.

## 2. Invite a team member

Needs the **Team** permission (and you can only give access within your own).

1. **Team › Invite a member.** Enter the e-mail, then choose a preset or tick the permissions. Under the list you see a one-line summary of what the person will be able to do. Ticking everything is full access
   and asks for the word `FULL ACCESS`.
2. Enter a **fresh code from your own authenticator app** and send. That code confirms the invitation (there is no second prompt).
3. The person receives an e-mail with a link that works **once** and expires in **72 hours**. The invitation shows under **Team › Invitations** (Pending). **Resend** gives a new link (the old one stops working; at most
   5 sends, 60 seconds apart); **Revoke** cancels it. Up to 50 invitations can be open.
4. The person opens the link, chooses a **name and password** (12+ characters), scans the **QR code** (or types the key) into an authenticator app and enters its first code. Only then does the account exist. They
   are then sent to the normal sign-in. Nobody else sees their password or key.
5. You and the other full-access members get an e-mail when someone joins. The audit trail records the invitation, resend, revoke and acceptance (`admin.staff.invited|invite_resent|invite_revoked|invite_accepted`).

If the e-mail could not be sent, the console says so (the invitation exists): fix the mail settings and use **Resend**. An invitation link is a secret: never forward it. Anyone with the link and a working
authenticator app could join, so if it went to the wrong place, **Revoke** it and invite again.

**Change someone's access:** Team › Members › **Edit access**, pick the new list, enter your authenticator code. It applies immediately, even to a session that is already open. **Disable** signs the person out at once.
**Someone lost their password or authenticator app:** Team › Members › **Reset sign-in** (needs your authenticator code; [ADR-0041](adr/0041-reset-staff-sign-in.md)).

- Their current password and authenticator stop working **at once** and they are signed out everywhere, so a lost phone cannot be used while the reset is open. The row shows **Sign-in reset pending**.
- They get an e-mail with a link (works once, **24 hours**), choose a **new password** and scan a **new QR code**. You never see either secret. When they finish, you and they get a notice; the audit trail records `admin.staff.reset_requested|reset_resent|reset_cancelled|reset_completed`.
- **Send link again** gives a new link (the old one stops; at most 5 sends, 60 seconds apart). **Cancel reset** gives them their old password and authenticator back (use it when the reset was a mistake or the phone was found).
- You can reset only people whose access is within yours, and not yourself. If the **last administrator** loses their sign-in, nobody can reset them from the console: the operator runs `npm run admin:reset` (see below), which also replaces an open reset.

## 3. Day to day

**Verifications** (`reviewer`, `admin`). The queue lists applications waiting for review, oldest first. Open one to read the declared details, the **checklist of documents the merchant's country requires** (what is complete, what is missing; see [kyc-documents.md](kyc-documents.md)) and the documents (each shows the kind and side the merchant chose; a file marked **Other rules** was uploaded under another country's rules and does not count; downloads are attachments). Opening an
application and each document is written to the audit trail with your staff id. Then **Approve** or **Reject**:

- both ask for an authenticator code if you have not entered one in the last 5 minutes;
- **Reject** needs a reason: the merchant reads it, so keep it factual and free of internal notes (max 300 characters). The merchant can fix the application and submit again;
- approving also approves the payout account(s) the merchant added in the verification wizard, and e-mails the merchant;
- another reviewer may have decided first: you then see "only an application that is under review can be decided" and nothing changes.

**Payout wallets** (`support` can read; `reviewer`, `admin` decide). The queue lists wallets added in Settings > Payouts, oldest first, with the network, the merchant and the **masked** address.
Check that the merchant is verified and that the wallet makes sense for them. Approve or reject (a reason is required and shown to the merchant). A wallet can only be approved for a business whose
verification is **approved**. After approval a wallet waits `wallet_cooloff_hours` (24 by default) before it can receive a live withdrawal.

**Withdrawals** (`support` can read; `reviewer`, `admin` process; design: [ADR-0017](adr/0017-usdt-payouts.md)). Merchants withdraw in USDT. The queue shows `pending` withdrawals first, oldest first. To pay one:

1. Open it and check the amount: **USDT to send** is what the merchant receives (the amount minus the fee, converted at the frozen rate for EUR balances). Never send a different amount.
2. **Show address** reveals the full wallet address (a fresh authenticator code, and the reveal is written to the audit trail). Copy it and check the **network**: a wrong network cannot be recovered.
3. **Start** moves it to `In transit` (the merchant can no longer cancel). Send the USDT from the company wallet.
4. **Mark as paid** with the transaction hash (it must be valid for the network and cannot be used twice). The merchant is e-mailed.
5. If you cannot send it, **Mark as failed** with a reason the merchant can read: the whole amount, fee included, goes back to their balance.

Test-mode withdrawals are simulated by the system and never appear as work for you to do.

**Payout settings** (read: every role; change: `admin`). The platform's withdrawal terms: the **fee** (US$5.00 by default, deducted from the amount), the **minimum** per currency (US$100.00 and €100.00),
the **EUR→USD and BRL→USD rates** (set each before anyone withdraws from a balance in that currency: with no rate those withdrawals are refused; update them as often as your policy needs), the BRL minimum, the per-withdrawal and rolling-24-hour
**limits**, and the two anti-takeover pauses (wallet cooling-off and the pause after a password or two-factor change; 0 turns one off). Every change needs a fresh authenticator code and is written to the audit trail with the
values before and after. They apply to withdrawals requested **after** the change: a withdrawal keeps the fee and rate it was created with. On a merchant's page, **Payout terms** sets a fee and limits for that merchant only
(empty = the platform's).

**Merchants and payments.** Search merchants by e-mail, name or account id. A merchant page shows the owner, users, payout accounts, live volume and ledger balance per currency, recent payments and the
latest security-relevant events (type, time, IP). **Payments** lists sales across all merchants (live by default), filterable by status, currency, date range and merchant, and searchable by payment id,
customer e-mail, merchant e-mail or account id.

**Pending items of Brazilian accounts** (`merchants:read`; [face-verification.md](face-verification.md)). To chase Brazilian merchants, the **Merchants** list has a **Pending** column and a **Pending** filter (All merchants / Pending face
verification / Pending 2FA / Pending face or 2FA). The badges, shown in the list and in the merchant's page header, are: **Face: waiting** (e-mail sent, link not opened), **Face: link opened** (not recorded), **Face: link expired**,
**Face: e-mail not sent** (under review but no e-mail went out, for example submitted before the feature was switched on) and **2FA** (the owner has no authenticator, whatever the verification status). Face is pending only while the
application is **under review** and its latest verification is not recorded (accounts approved before the feature are not pending, and nothing is face-pending with `FACE_VERIFICATION=off`). Only Brazilian accounts are ever
pending. The owner's e-mail is in the row; the list shows statuses only (no video, link or phone), and viewing it is not audited, like the rest of the list.

**Blocking a merchant** (`reviewer`, `admin`; design: [ADR-0016](adr/0016-account-blocking.md)). On a merchant's page, **Account status** shows Active or Blocked (since when, by whom, and the internal note).
**Block account** asks for a note (required, max 300 characters, **for the team only**: the merchant is never told it) and a fresh authenticator code, and e-mails the merchant. **Unblock account** needs the
code and a confirmation. The list can be filtered to **Blocked only** and shows a **Blocked** badge; the overview counts blocked merchants. Blocking twice (or unblocking an active account) changes nothing.

| A blocked merchant **cannot**                                                         | A blocked merchant **can still**                                                     |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Request payouts (test or live), add / confirm / remove payout accounts                | Sign in (sessions are not ended) and see balances, payments, payouts, settings       |
| Use the payments API `/v1` (every call, test and live keys: `403 account_blocked`)    | Revoke API keys and manage webhook endpoints; outbound webhooks keep being delivered |
| Create payment links or simulated payments in the dashboard, or create new API keys   | **Refund** payments from the dashboard (money goes back to the customer)             |
| Take a new payment on a link that is still open (the hosted page answers "not found") | Finish a charge that was **already in flight**: its result is booked normally        |

The merchant sees a red notice on every page of the dashboard — "Your account is blocked … contact support@cajusub.com.br" — and the API error carries the same address. Everything comes back at once on
unblock. Write the note as you would for a colleague who takes over the case: it is kept in the audit trail (`admin.merchant.blocked`, with your staff id) and shown on the merchant page.

**Face verification of an approved merchant** (`kyc:review` + a fresh authenticator code; Brazil, with `FACE_VERIFICATION=on`). On the merchant's page, **Face verification** › **Request face verification** e-mails the owner a
link to record a short video. **Until it is recorded, money cannot leave the account** (withdrawals, Pix withdrawals, PIX OUT, changes to payout accounts); receiving payments is not affected. The card shows who asked,
since when, the masked address and the link; use **Send a new e-mail** if the link expired, or **Cancel request** to release the money without a recording (for a person who cannot be reached, or a request made by
mistake). The recording lifts the hold by itself, and you can watch it on the same card. Audited ([ADR-0036](adr/0036-face-reverification-of-approved-accounts.md), [`face-verification.md`](face-verification.md)).

**Password reset** (`merchants:reset_password`: `admin` by default). On a merchant's page, under **People**, **Send password reset** e-mails that person the usual single-use link (30 minutes) **to the address on
file**, after a confirmation and a fresh authenticator code. You never see the link and no password is set: nothing changes until the person opens it. At most 3 a person per hour. The console says
"sent to a***@…", which means queued for that address, not delivered: if people report that nothing arrives, check the sender domain at the e-mail provider ([`deployment.md`](deployment.md) step 6). Audited as
`admin.user.password_reset_sent` ([ADR-0035](adr/0035-staff-password-reset.md)).

**Meet** (every member can start and join; full access adds the moderation). **Main menu › Meet** opens the meeting page **in a new tab** (`/meet`): the call does not depend on the console's tab, and that tab keeps your session alive while the call lasts, so you are not signed out of a long meeting. Start a meeting (a title and, if you want, "show it to the whole team") and share the link, or join with a code or a link. Before entering you see yourself and choose the microphone and camera; in the call you can mute, turn the camera off, **share your screen**, use the **chat** (an administrator, or somebody an administrator allows during the call with the paperclip next to their name in **People**, can also **share a file** there: documents, spreadsheets, presentations, text, pictures, videos (mp4, mov, webm…) and zip, 7z or rar archives, up to 50 MB, which everybody in the meeting can download; files are deleted the moment the meeting ends, [ADR-0043](adr/0043-meet-chat-files.md), [ADR-0047](adr/0047-meet-more-files-and-full-screen.md)), put anybody's picture or a shared screen on the **whole screen** (the corner button or a double click; Escape comes back), see who is there, leave, and (whoever started it, or any administrator) **End for everyone**. Up to **10 people**; a meeting closes 2 minutes after it empties and after 12 hours at most; a restart of the server ends every meeting. The link keeps the code after a `#`: it is never sent to a server.
**Administrators** (members with every permission) also see **Invite people**: search platform users by name or e-mail and send each an e-mail with the link, or **invite every user** (any signed-in user can join; every dashboard gets a notice). Invited users enter through their own Cash.ew login and see **nothing but the meeting** (no menu, no console). In **People**, an administrator **locks** the microphone, the camera, the screen sharing or the chat, for everybody or for one person; only an administrator can unlock, and a lock holds even if the person leaves and comes back. Administrators are never locked. For a big audience: lock everybody's microphone and camera, and let only the speakers talk. Audio and video go straight between the browsers, encrypted; **nothing is recorded**, the chat is kept only while the meeting lasts. Audited as `admin.meet.created|joined|invited|locked|ended` ([ADR-0038](adr/0038-meet-staff-video-meetings.md), [ADR-0039](adr/0039-meet-guests-locks-chat.md)).

**Showing a wallet's address.** On a merchant's page (Payout wallets) and in the **Approved** tab of the payout wallets page, an approved wallet has **Show address** (**Show Pix key** for Pix), for members with `payouts:process`: it asks for a fresh authenticator code, shows the full address in a window with a copy button, and is recorded in the audit log (`admin.payout_account.address_revealed`, without the address). Closing the window forgets it ([ADR-0040](adr/0040-show-approved-wallet-address.md)).

**Fees** (read: every role; change: `admin`). What a merchant pays on each successful payment is a rate (a percentage plus a fixed amount) per payment method, currency and number of installments. The full
model, the order in which rates are chosen and worked examples are in [`fees.md`](fees.md). In short:

- **Administration → Fees** holds the platform defaults, charged to every merchant that has no rate of its own (USD 2.9 % + $0.30 and EUR 1.5 % + €0.25 to start with; these two can be edited, not removed).
- **Merchants → a merchant → Pricing** shows that merchant's **custom rates**, the rates that apply to it (each row says **Custom** or **Default**) and a **fee calculator**. **Add a rate** creates one for this
  merchant; **Change** edits its percentage and fixed amount (the method, currency and installments of an existing rate are fixed: add a new rate and remove the old one); **Remove** sends the merchant back to
  the next matching rate.
- Type the percentage in percent with up to two decimals (`2.9`, `2,9`, `5`) and the fixed amount in the main unit of the currency (`0.30`). **5 % + $1.00 on $100.00 charges $6.00** (the percentage first,
  then the fixed amount); the calculator shows exactly this before you save anything.
- Every change needs a fresh authenticator code, is written to the audit trail (`admin.fees.rule_set` / `admin.fees.rule_deleted`, with the rate before and after) and applies to payments created **after**
  it: payments already made keep the rate they were charged, and so do their balances and reports.
- Merchants read their own rates (only theirs) in **Settings → Pricing**.
- Before saving, check the **calculator** with a typical amount; a rate typed with the decimal in the wrong place (`29` instead of `2.9`) is the likeliest mistake. Percentages above 50 % and fixed amounts above
  1,000.00 are refused.

**Acquirer** (`admin` only; guide: [acquirer.md](acquirer.md), design: [ADR-0019](adr/0019-acquirer-credentials.md)). Where the payment provider's keys (Stripe) are configured, per mode. A second card, **EaglePay · MB WAY**, holds the live credentials of MB WAY ([mbway.md](mbway.md), [ADR-0022](adr/0022-mbway.md)); register the webhook address it shows in the partner's dashboard. The page shows where the keys in use come
from (saved here, the server's environment, or none) and only their **last characters**. **Configure / Replace / Remove keys** each ask for a **fresh authenticator code** (typed in the dialog; a code cannot be used twice)
and, for live, the word `LIVE`. The keys are checked with Stripe before they are saved; the change applies to new payments at once; every administrator is e-mailed. No other role can open the page.

**Notifications** (`admin` only; guide: [notifications.md](notifications.md), design: [ADR-0020](adr/0020-in-app-notifications.md)). Compose a message for the bell in the merchants' dashboard: a title, a text, a kind, an optional link
inside the dashboard and an optional expiry, with a preview and the **live number of accounts** that will receive it. **Send** asks for your confirmation window and shows that number; it is refused if the audience changed
meanwhile. A sent notification can be taken down but not edited. The history shows recipients and the read rate.

**Marketing › Campaigns** (`admin` only; guide: [marketing.md](marketing.md), design: [ADR-0021](adr/0021-email-campaigns.md)). E-mail to users. **Marketing** goes only to people who opted in; a **service message** goes to
every verified user and needs its own typed word. Starting a campaign needs the typed word, the exact recipient count and a **fresh authenticator code**; it can be scheduled, paused and canceled, and sending is limited
per second and per day (**Sending limits**). Set up a verified sending domain and the footer address first.

**Audit trail** (`admin`). Filter by event type (`admin.` shows everything staff did) or by merchant. Staff events: `admin.login.success|failed|challenge`, `admin.mfa.failed`, `admin.step_up`,
`admin.password.changed`, `admin.kyc.details_viewed`, `admin.kyc.document_viewed`, `admin.kyc.approved|rejected`, `admin.payout_account.approved|rejected|address_revealed`, `admin.withdrawal.started|paid|failed|address_revealed`, `admin.payout_settings.updated`, `admin.merchant.blocked|unblocked`, `admin.fees.rule_set|rule_deleted`, `admin.acquirer.updated|removed|verified|verify_failed|totp_failed`, `admin.staff.created|reset|disabled|enabled|invited|invite_resent|invite_revoked|invite_accepted|permissions_changed`.
Entries name the staff id, never an e-mail address or a secret. The trail is a hash chain and cannot be edited.

**Team** (`admin`). Disable a member who leaves (their sessions end at once) or enable them again. You cannot disable yourself or the last active admin.

## 4. Lost device or password

An operator runs `npm run admin:reset -- --email person@your-company.com`: new temporary password and a new authenticator secret, every session of that person is signed out, they must set a new password.
A disabled member is reset first by enabling them in the Team page.

## 5. Restrict where it can be used (recommended)

Set `ADMIN_ALLOWED_IPS` on the server to the fixed addresses of your office or VPN (comma-separated IPs or CIDR ranges, IPv4 or IPv6), for example `203.0.113.7, 198.51.100.0/24`. Every other address then gets a
plain 404 from `/api/admin`, so the console does not even reveal that it exists. `TRUST_PROXY` must be correct (on Render: `1`), otherwise the server sees the proxy's address, not the visitor's. Keep a way
to change the variable that does not depend on being inside the allowed network.

## 6. Limits worth knowing

- Sessions end after 15 minutes without use and after 8 hours; decisions need a code from the last 5 minutes.
- Five wrong passwords or codes lock that e-mail address for 15 minutes (doubling), exactly like merchants.
- A TOTP code can be used once: signing in and then immediately changing the password or deciding needs the **next** code.
- Not in the console yet: refunds, payouts, inviting people by e-mail (see ADR-0014), scheduling a fee change for a future date, volume-tier pricing (see ADR-0015).

## Sign-in lockout (what happens when someone guesses your password)

Wrong passwords are counted **per client network**: five wrong guesses from one network lock that network (15 minutes, doubling up to 24 hours), not you. If you
sign in from your usual place you are unaffected; a shared ceiling of 40 wrong guesses per 15 minutes from everywhere refuses networks you have **not** signed in from
before and never the ones you have. Wrong authenticator codes still lock the address (they need your password first). `admin:reset` clears every counter.
Set `ADMIN_ALLOWED_IPS` so strangers never reach the sign-in at all ([`environment.md`](environment.md)).
