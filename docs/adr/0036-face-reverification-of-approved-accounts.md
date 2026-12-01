# ADR-0036 — Face verification of an approved account (money stays in until it is done)

**Status:** Accepted

**Context.** [ADR-0031](0031-face-verification.md) records a short video of the person while the application is under review. Staff also need it AFTER approval: a change in behaviour, a doubt about who is using
the account, a legal request. Asking by e-mail is not enough if the money can still leave in the meantime.

**Decision.**

- **One request, one hold.** `POST /api/admin/merchants/:accountId/face-recheck` (`kyc:review` + a fresh authenticator code) e-mails the account owner a new link (same page, same 5 minutes, one use) and, **in
  the same transaction**, puts a hold on the account: `accounts.face_hold_at` / `face_hold_by` (both set or both empty, a `CHECK`). There is never a hold without a link nor a link without its hold; if the message
  cannot be queued the hold is taken off again.
- **What the hold stops: money LEAVING.** Withdrawals (USDT and Pix), PIX OUT (dashboard and `/v1`), adding or removing a payout account, and the staff desk starting or paying a withdrawal. It does NOT stop
  receiving payments, refunds, sign-in, reading, the API keys or the team. Error `403 face_verification_pending` with the same words everywhere (`FACE_HOLD_MESSAGE`); `PixOutState.inactiveReason` = `face_check`.
- **Enforced three times.** (1) the route guard `requireNoFaceHold` on the signed-in account row, read on every request; (2) the services that decide about money take the account row's lock and read the
  hold (`assertAccountActive(db, id, { lock, moneyOut })`), so a hold being put on and a withdrawal in flight serialise; (3) the database: a trigger refuses to INSERT a withdrawal for an account with the hold, so
  no code path, present or future, can create one.
- **It ends in two ways.** The person records the video: the recording and the end of the hold are ONE transaction (a stored recording that leaves the hold on, or a hold lifted without a recording, cannot happen).
  Or staff cancel (`POST …/face-recheck/cancel`, same permission and code): the hold is lifted and the live link stops working. Cancelling twice changes nothing and is audited once.
- **The application's own recording is history.** `face_verifications.purpose` (`kyc` | `recheck`, frozen) separates them: one recorded row per account AND purpose, so a re-verification never replaces the
  recording the account was approved with. The database only accepts a `recheck` row for an approved account whose hold is on, and a hold only on an approved Brazilian account.
- **Same limits as the application's link.** Cooldown 60 s between e-mails (not for staff's first request: a deliberate act behind a code) and 5 an hour per account. The merchant's own "send again" button and
  staff's `POST …/face-recheck/resend` both work while the hold is on.
- **Same country rule as ADR-0031:** Brazilian accounts, with `FACE_VERIFICATION=on`. Anything else answers `409 face_unavailable` and nothing changes.
- **What people see.** The merchant: a notice on every page (lazy, not dismissible) that names the masked address and offers a new e-mail, a disabled withdrawal button that says why, `account.faceCheckPending`
  on the session. Staff: a "Face verification" card on the merchant page (who asked, since when, the link, the video once recorded) and the merchants list filter `pending=face` includes these accounts.
- **Audit** (no address, no token): `admin.kyc.face_recheck_requested`, `kyc.face_recheck_completed`, `admin.kyc.face_recheck_canceled`, plus the usual `…face_link_sent` with `purpose: 'recheck'`.

**Consequences.** Staff can put an account on hold without blocking it, and the merchant is told exactly what to do. The cost is a state that can wait for a person: there is a cancel for a person who cannot be
reached, and the merchants list shows who still owes the recording. Tests: `backend/test/face-recheck.test.ts` (16: permissions, step-up, who it applies to, one hold and one e-mail under a race, a refused e-mail,
every money-out path, the database refusals, the recording that lifts it, the expired link, cancel), `frontend/src/features/face/faceCheckNotice.test.tsx`, `features/admin/faceRecheck.test.tsx`,
`features/balances/payoutReadiness.test.tsx`.
