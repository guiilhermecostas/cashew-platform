# ADR-0020 — In-app notifications

**Status:** Accepted

**Context.** The bell in the merchant dashboard was an empty placeholder. Staff need to tell merchants things that are not an e-mail (an incident, a feature, a reminder), and the platform itself should leave
a short notice in the dashboard when something happens to an account (a verification decision, a wallet decision, a withdrawal result, a block). Whatever is shown is read by a person who trusts the product,
so it must never be a way to inject markup or to send someone to a hostile address.

**Decision.**

- **Two tables.** `notifications` holds the message (title ≤ 80, text ≤ 600, `kind` info | success | warning | important, an optional in-app `link`, an optional expiry, `status` draft | sent | deleted, the
  audience filters that were used). `notification_recipients` holds one row **per account** that received it, with its own `read_at`.
- **Fan-out at send time.** Sending resolves the audience **now** into recipient rows, in the same transaction that marks the notification sent. Who received it is therefore a recorded fact, not a query
  that changes with the data. The audience is `{}` (everyone) or AND-ed filters (verification status, country, a list of up to 200 account ids); one function (`engagement/audience.ts`) builds the
  `WHERE` clause, with every value a bound parameter, and is used for the live count, the confirmation and the insert, so they cannot disagree.
- **Plain text, in-app links only.** The API stores and returns text; the web app renders text nodes (no HTML, no markdown). The link is validated as a path inside the dashboard (`/balances`,
  `/settings?tab=payouts`): never `https://…`, never `//host`, never a scheme. The web app follows it with the router.
- **The merchant's view is scoped by the session.** `GET /api/notifications` lists the signed-in account's rows only (newest first, keyset cursor, unread count); the account never comes from the request and
  unknown query parameters are refused. `POST /:id/read` and `/read-all` are idempotent; a notification the account never received is exactly "not found", whoever else has it. The author, the audience and the
  other recipients are never part of an answer. A blocked account can read (that is how the notice of the block reaches it).
- **System notices through one function.** `systemNotify(ctx, accountId, key)` with a fixed catalogue of wording (`notifications/system.ts`): verification approved/rejected, wallet approved/rejected,
  withdrawal paid/failed (live only), account blocked/unblocked. It is called **inside the transaction** of the change that causes it, so the notice exists if and only if the change committed, and it fires
  once (the change is already guarded by its own state check). The text never contains a rejection reason, an internal note or an address; the e-mails that already existed are unchanged.
- **Staff side.** Permission `notifications:manage` (administrators only). Compose (with a preview of the bell and a live count), save a draft, send, take down. **Sending** needs the step-up and the exact
  recipient count the person confirmed: if the audience changed meanwhile the send is refused and says the new count; a second send of the same notification is refused. A sent notification is history: it can
  be taken down (soft delete: it leaves every bell at once) but not edited. Every create, update, send and delete is audited with the staff id and the counts, never the text.
- **The bell.** An unread badge (spoken as "3 unread"), a panel with the latest 20, "Mark all as read", polling once a minute while the tab is visible and again on focus.

**Consequences.** (+) a notice can be sent to a precise audience with a recorded outcome; nothing the author types can become HTML or a link out of the product; merchants can only ever read their own rows.
(−) a notification is per account, not per user (every user of the account sees the same read state); recipients are fixed at send time, so an account created afterwards does not receive it; no scheduling and
no push channel yet.
