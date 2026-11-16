# Team access (merchant dashboard)

The owner of an account can give other people access to it — developers, finance, support, assistants — **without sharing a password**. Each person signs in with their own e-mail, password and
authenticator, holds only the permissions they were given, and everything they do is recorded under their own name. Decision record: [ADR-0026](adr/0026-merchant-team-access.md).

## For the account owner

**Settings › Team** (visible to people who may manage the team). You need **two-step verification on**: every change of access asks for a fresh 6-digit code from your authenticator.

### Invite someone

1. **Invite people** → the person's e-mail.
2. Choose what they may do: a preset (**Analyst**, **Support**, **Developer**, **Finance**, **Full access**) or tick the permissions one by one. A permission that needs another one brings it along (withdrawals
   need balances and wallets). Permissions marked **Sensitive** move money, open a way in or hand out access: give them deliberately.
3. Type your authenticator code. **Full access** (every permission) also needs the word `FULL ACCESS`.
4. They get an e-mail with a single-use link (valid 72 hours). They choose their name, phone and password, set up an authenticator app on their phone, and accept the Terms. Then they sign in normally.

You can **resend** an invitation (the old link stops working) or **revoke** it. An invitation shows as _Expired_ after 72 hours.

### What each permission allows

| Permission                     | Allows                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------- |
| View payments                  | Payments list and details, the home overview                                                      |
| Create payments                | Payment links and test payments                                                                   |
| Refund payments ⚠              | Send a customer's money back                                                                      |
| View balances                  | Balances and the history of withdrawals                                                           |
| Request withdrawals ⚠          | Withdraw to an approved wallet (always with **their own** authenticator code) and cancel one      |
| View / Manage payout wallets ⚠ | See wallets / add and remove them (each new wallet still has its waiting period and staff review) |
| View reports                   | KPI reports                                                                                       |
| Manage API keys ⚠              | See, create and revoke API keys                                                                   |
| View / Manage webhooks         | See endpoints and deliveries / add, change, test, re-send                                         |
| Manage verification ⚠          | Fill in and send the business's identity verification and documents                               |
| Manage the team ⚠              | Invite, change and remove people — only within their own access                                   |

Everyone, whatever their access, can manage **their own** profile, password, two-step verification, sessions and notifications.

### Change access or remove someone

**Edit access** changes what a person can do; it takes effect **on their next click**, with no sign-out. **Remove** ends their sessions immediately; they can no longer sign in. Their name stays on the
history (payments they refunded, keys they created). Removing someone does **not** revoke API keys they could see: review **Developers › API keys** and rotate what they had access to.
You can invite a removed person again later; they set a new password and a new authenticator.

### Rules that cannot be bent

- You cannot change **your own** access, and **nobody can change or remove the owner**.
- You can only give — and only manage people who hold — access you have yourself.
- An e-mail address can belong to **one** account. If the person already has a Cash.ew account, they receive a notice, not a link, and need another address.
- Up to **25 people** per account (pending invitations count), up to **20** open invitations.
- Everything is in the account's activity trail: who invited, who accepted, who changed what (before and after), who removed whom.

### Withdrawals and the security pause

The pause that follows a password or two-step change (see [payments](payments.md)) follows the people who can move money: the owner, full-access members and members with **Request withdrawals** or **Manage
payout wallets**. A developer changing their password does not pause anyone's withdrawals; a new person who gets money powers does (as any new credential does).

## For the invited person

Open the link from the e-mail on the device where you want to sign in. Scan the QR code with an authenticator app (or type the key), enter your details and the 6-digit code, and accept the Terms. The
link works once. If it says it is not valid or has expired, ask the owner to re-send it. You only see the pages your access covers; anything else says so plainly.

## For developers

- **Where the rules live.** `shared/src/team-access.ts` (catalogue, presets, labels, closing) and `shared/src/team.ts` (schemas); `backend/src/plugins/team-access.ts` (**the** route table, one hook);
  `backend/src/modules/team/` (members, invitations, routes, authenticator step); `backend/src/db/migrations/0015_team.ts`; mails in `backend/src/lib/team-mails.ts`; the web app: `frontend/src/lib/access.ts` (`useAccess()` / `can()`), `components/NoAccess.tsx`, `features/team/` (Settings › Team, the invite and edit dialogs, the public `/invite` page). `shared/src/team-roles.ts` is the small part the session needs (kept apart so the entry bundle stays small).
- **Adding a dashboard route** → add `'METHOD /api/path/:id': all('permission')` (or `self`) to `ROUTE_POLICY`. Forget it and the route is owner-only and `test/team-access.test.ts` fails, naming it.
- **Adding a permission** → add it to `TEAM_PERMISSIONS` and `TEAM_PERMISSION_META` (with `implies`), use it in the table. Full-access members and the owner hold it automatically; nobody else until it is granted.
- **Session**: `GET /api/auth/session` carries `access: { role, label, permissions }`; the web app hides what a person cannot use, the **API is the authority** (`403 forbidden`).
- **Endpoints** (all under `/api`; the first six need the signed-in person to hold `team:manage`):

  | Method and path                            | Purpose                                                                                   |
  | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
  | `GET /team`                                | People, open invitations, limits                                                          |
  | `POST /team/invites`                       | Create + e-mail an invitation (`email`, `permissions`, `totpCode`, `confirmFullAccess?`)  |
  | `POST /team/invites/:id/resend`            | New link and new enrolment (60 s cooldown, 5 sends)                                       |
  | `DELETE /team/invites/:id`                 | Revoke                                                                                    |
  | `PATCH /team/members/:id`                  | Change access (`permissions`, `totpCode`, `confirmFullAccess?`)                           |
  | `POST /team/members/:id/remove`            | Remove (`totpCode`)                                                                       |
  | `POST /auth/team-invite/start` · `/accept` | The invitee, **no session**: Origin-checked, rate-limited, one answer for every dead link |

- **Tests**: `team.test.ts` (flows, races, isolation, DB guards, recipients, migration), `team-access.test.ts` (the route table, exhaustively), `shared-team-access.test.ts` (catalogue).
