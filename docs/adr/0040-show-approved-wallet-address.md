# ADR-0040 — Showing the full address of an approved wallet

**Status:** Accepted

**Context.** Lists in the console show a payout wallet by a masked label (`Polygon · 0xbbeb…b453`); the full address was only available for a withdrawal that still has to be sent (`POST /withdrawals/:id/address`, ADR-0017). The person who sends money by hand also needs to see the address of a merchant's approved wallet from the merchant's page and from the wallets page.

**Decision.** `POST /api/admin/payout-accounts/:id/address` (the same protections as the withdrawal desk's reveal):

- permission `payouts:process` (reviewers and administrators) AND a fresh authenticator code (step-up); `POST`, never `GET` (an action with a record, never something a link or a prefetch can trigger); 30 a minute;
- only an **approved** wallet (or Pix key): a wallet in review, rejected or removed has nothing to send to (`409` / `404`);
- audited as `admin.payout_account.address_revealed` with the staff id, the wallet's id, its kind and network, and the merchant's account; **never the address**;
- the lists, the merchant page and every other endpoint keep carrying only the masked label (a test walks them after a reveal); the answer is `no-store`, and the page keeps it in the component's memory only: closing the window forgets it.

The button ("Show address" / "Show Pix key") is on the rows of approved wallets in the merchant's page and in the Approved tab of the payout wallets page, for members who hold `payouts:process`. This widens WHEN an address can be seen (any approved wallet, not only one with a withdrawal to send) but not WHO or HOW: the same people, the same fresh code, the same record.

**Consequences.** Tests: `backend/test/payout-account-address.test.ts` (7), the permission matrix (the route is in it), `frontend/src/features/admin/walletAddress.test.tsx` (8).
