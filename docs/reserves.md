# Rolling reserve ("retenção por venda")

A share of each live sale is held back from a merchant's balance, on top of the standard fees. Decision record: [ADR-0030](adr/0030-rolling-reserve.md).

## How it works

- **Default: 0 %** for every merchant. Staff set a percentage (0–100 %, two decimals) and the **hold days** (1–90, default 90) per merchant. A change applies to sales made **after** it.
- **On each LIVE sale**, after the standard fees, the percentage **of the ticket** is retained. Example: a sale of **US$ 100.00** with a **10 %** reserve retains **US$ 10.00** (the fee, e.g. US$ 3.20, is
  deducted as usual: the merchant's available balance grows by US$ 86.80). The reserve never exceeds what the fee leaves of the sale. Test-mode sales hold nothing.
- **Retained money is not available**, so it cannot be withdrawn. The merchant sees only the **total retained per currency** (Balances): USD, EUR and BRL. A live Pix sale holds its share like any other live sale, in BRL ([pix.md](pix.md)).
- **It is released** (given back to the available balance):
  - **on schedule**, after the hold days (at most 90 days from the sale), automatically; not while the sale has an open chargeback;
  - **by staff**, any time (see below);
  - **when the sale is refunded in full** (the sale is void);
  - and it is **used to cover a lost chargeback**: the chargeback keeps its debit, and the reserve gives back, oldest first, up to the chargeback's amount (never more than is held).
- **Fraud**: staff can **lock the merchant's reserve permanently**. Everything held stays held for good: nothing is released by the schedule, by staff or to cover chargebacks. This cannot be undone.

## For staff — `/admin` › **Reserves**

Permissions: `reserves:read` (look) and `reserves:manage` (change terms, release, lock).

- **List**: every reserve with the **sale** it came from (payment id, date and time), the **merchant** (name, e-mail), the sale amount, the percentage, what was retained, what is still held, what was released, its status and its release date.
  Filters: status, still held, merchant, currency, sale dates, amount, search (merchant e-mail, account id, payment id, reserve id). The strip on top totals what is held now across everything the filters match.
- **Detail**: the sale, the terms of that moment, and the history: held, every release (on schedule / by hand with the staff member / covering a lost chargeback / sale refunded).
- **Merchant page › Reserve**: the terms, what is held and released, and the actions:
  - **Edit terms** (percentage and hold days; future sales only; step-up).
  - **Release held funds**: one reserve (all or part) or everything held for the merchant. It needs a **fresh authenticator code** (a new one each time); an optional internal note is kept in the history.
  - **Lock the reserve permanently** (fraud): type `LOCK`, give the reason and a fresh authenticator code.
- **Telling merchants**: the updated Terms of Service (version 2026-11-16) describe the reserve; announce it with the console's notifications or an e-mail campaign before you set a percentage for a merchant.

## For merchants

Balances shows **Retained** per currency: money held back from your sales for up to 90 days. It can be used to cover chargebacks and is released automatically. Which sales and what percentage stay with the platform.

## Operations and audit

- Sweeper: every five minutes `releaseDueReserves` (bounded per run, safe on several instances).
- Audit: `reserve.held`, `reserve.released`, `admin.reserve.terms_set` (before and after), `admin.reserve.released`, `admin.reserve.locked`, `admin.reserve.code_failed`. Never the text of a note or the reason of a lock.
- Fraud follow-up (refunding the affected customers, reporting to the authorities) is done by people, outside the product.

## For developers

`shared/src/reserves.ts` (contract) · `backend/src/modules/reserves/` (service, merchant route) · `backend/src/modules/admin/reserves*.ts` (staff) · `backend/src/db/migrations/0018_reserves.ts`
· ledger types `reserve` and `reserve_release` · hooks: `bookSucceeded` and `recordPayment` (hold), `applyRefund` (full refund), `applyOutcome` in `chargebacks/service.ts` (cover). Tests: `reserves.test.ts`.
