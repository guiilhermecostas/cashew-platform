# ADR-0026 — Sharing a merchant account with a team

**Status:** Accepted

**Context.** An account had exactly one person on it. Merchants need to give their developers, finance staff and assistants access **without sharing a password**, with each person limited to
their job, and — when the owner chooses — to hand over everything. Everything a team member does must be traceable to that person, and the money must stay as safe as it was with one user.

**Decision.**

- **Same account, more people.** `users.account_id` already allowed it. A person is a row in `users` with `team_role`: `owner` (the person who opened the account; exactly one, enforced by a unique
  partial index), `admin` (**full access**: every permission of the catalogue, today's and any added later) or `member` (exactly `team_permissions`, a JSON list). Migration `0015_team` also adds
  `disabled_at` (a removed person) and `invited_by`, and the table `team_invites`. Every existing user is an owner. An address belongs to **one** account (the unique index on `lower(email)` is global).
- **Permissions are data, in one catalogue** (`shared/src/team-access.ts`): payments (view, create, refund), balances, withdrawals, wallets (view, manage), reports, API keys, webhooks (view, manage),
  verification and team. Dependencies are closed (a withdrawal needs balances and wallets) in the picker **and** on the server. Presets (Analyst, Support, Developer, Finance, Full access) are only
  shortcuts. Sensitive permissions (refunds, withdrawals, wallets, API keys, verification, team) are marked in the picker.
- **One table decides every route** (`backend/src/plugins/team-access.ts`): a single `preHandler` hook maps `METHOD pattern` to `self` / `all` / `any` / `owner`. **A route that is not in the table is
  owner-only** (fail closed), and `test/team-access.test.ts` walks every registered route: an undecided route fails the build, a stale entry fails the build, and for every entry a member holding
  exactly what it asks for passes while a member holding everything else is refused. The permission is read from the database on **every request**, so a change or a removal applies at once
  (no token to expire). The staff console and the `/v1` API-key surface are separate realms and untouched.
- **Nobody grants what they do not hold, nobody touches the owner.** Inviting, changing access, re-sending, revoking and removing are limited to access within the actor's own permissions,
  checked again inside the transaction against the live row; not oneself; never the owner (the database refuses it too: `users_team_guard` trigger). Handing out **all** permissions needs the typed
  word `FULL ACCESS`. Managing the team is itself a permission (`team:manage`) that the owner can give.
- **A fresh authenticator code confirms every change of access** (invite, change, remove), single-use and spent in the transaction that applies it, with the sign-in and second-factor lockouts. The
  person must therefore have two-step verification on.
- **Invitations are tokens, not accounts** (same design as [ADR-0023](0023-staff-invitations-and-permissions.md)): 256-bit token in the URL fragment (`/invite#token=…`), only its SHA-256 stored,
  72 hours, one open invitation per address **per account**, at most 20 open, 25 people per account, 5 sends, 60 s between sends; a re-send replaces the token; one answer for every unusable
  link. The invitee sets their own name, phone, password, **authenticator** (mandatory for team members) and accepts the Terms; the mailbox is proved by the link, so the address counts as verified.
  Acceptance is one transaction under the invitation's row lock; of any number of parallel accepts exactly one creates the member. The invitee is not signed in.
- **No address probing.** Whoever invites is never told whether an address already has an account elsewhere: the response is identical, the invitation exists, and the address's owner receives a
  notice instead of a link.
- **Removing is disabling.** `disabled_at` is set, every session ends in the same transaction, sign-in answers like any wrong password, password reset sends nothing, pending challenges and mail tokens
  are void. The row stays: the audit trail and the records the person created keep naming them. The same address can be invited again to the **same** account and comes back with the new access, a new
  password and a new authenticator (their old recovery codes are void).
- **Account-wide e-mail follows responsibility.** Withdrawal mails go to the owner, full-access members and members who may see balances; wallet decisions to those who may see wallets; identity
  verification results to those who manage it; a block or unblock to everyone still on the team; campaigns never to removed people. The **security pause** after a password or two-step change now follows
  the people who can move money (owner, full access, `payouts:request`, `wallets:manage`), so a developer changing their password does not stop the finance team (a new person given money powers does
  start the pause, as any new credential does).
- **Everything is audited** under the actor's own user id: `team.invited`, `team.invite_resent`, `team.invite_revoked`, `team.invite_accepted`, `team.permissions_changed` (before and after),
  `team.member_removed`, `team.code_failed`. The owner and everyone who manages the team are told when someone joins; the member is told when their access changes or ends.

**Consequences.**

- Production needs migration `0015` applied and a working mail transport (an invitation whose e-mail failed is reported as such and can be re-sent).
- A new dashboard route **must** be added to `ROUTE_POLICY`, or it is owner-only and the access test fails: that is the point.
- API keys a removed person could see are **not** revoked automatically (a key belongs to the account); the removal dialog says so. Ownership transfer and one person on several accounts are out of scope.
