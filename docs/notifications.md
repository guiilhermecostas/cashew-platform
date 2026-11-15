# In-app notifications

The **bell** in the merchant dashboard header shows what the platform and the team want an account to know. Design and reasons: [ADR-0020](adr/0020-in-app-notifications.md).

## For merchants

- The bell shows a badge with the number of unread notifications ("3 unread" for screen readers). The panel lists the latest 20, newest first. Clicking one opens its page (if it has one) and marks it read;
  **Mark all as read** clears the badge. The list refreshes about once a minute while the page is open and when you come back to the tab.
- Everything is shown as plain text.
- A notification stays visible until its expiry (if it has one) or until staff take it down.

## For the team (`/admin` › Notifications, administrators only)

1. **Write it.** Title (80 characters), text (600), a kind (info, success, warning, important), an optional link **inside the dashboard** (`/balances`, `/settings?tab=payouts`; external addresses are refused)
   and an optional "hide after" time. The **preview** shows it as the merchant will see it.
2. **Choose who gets it.** Everyone, or a specific audience: verification status, countries (two-letter codes), and/or a list of account ids (up to 200). Filters are AND-ed. The page shows the **live number of
   accounts**; it is the same count the server uses to confirm.
3. **Send.** The confirmation names the number of accounts. If the audience changed while you were deciding, the send is refused and tells you the new number. Sending needs your confirmation window (a code
   if you have not entered one in the last 5 minutes). A second click, or a second tab, cannot send it twice.
4. **History.** Every draft and sent notification, with the number of recipients and the percentage that read it. A draft can be edited and deleted; a sent one can only be **taken down** (it leaves every
   bell at once; the record stays).

## Notices the platform raises

| Event                                 | Title shown                       | Where it points                              |
| ------------------------------------- | --------------------------------- | -------------------------------------------- |
| Identity verification approved        | Your account is verified          | Dashboard                                    |
| Identity verification rejected        | We could not verify your account  | Verification                                 |
| Withdrawal wallet approved / rejected | Withdrawal wallet approved / not… | Settings › Payouts                           |
| Live withdrawal paid / failed         | Withdrawal sent / could not be…   | Balances                                     |
| Account blocked / unblocked           | Your account is blocked / active… | (the blocked notice has the support address) |

They are created in the same database transaction as the change itself, so a notice exists if and only if the change happened. They never contain a rejection reason, an internal note or an address.

## API

Merchant session (cookie + CSRF), the account is always the session's:

| Method & path                         | Notes                                                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| `GET /api/notifications?limit&cursor` | `{ data, nextCursor, unread }`. `limit` 1–50 (default 20). Unknown parameters → 400. |
| `POST /api/notifications/:id/read`    | Idempotent. Not a recipient / unknown id → 404.                                      |
| `POST /api/notifications/read-all`    | `{ updated }`.                                                                       |

Staff (`/api/admin/notifications`, permission `notifications:manage`): `GET /` (history), `POST /` (draft), `PUT /:id` (edit a draft), `DELETE /:id` (take down; step-up), `POST /audience-count`
`{ audience }` → `{ count }`, `POST /:id/send` `{ confirmCount }` (step-up).
