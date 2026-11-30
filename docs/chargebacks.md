# Chargebacks

A chargeback is a customer's bank taking a payment back. Decision record: [ADR-0029](adr/0029-chargebacks.md).

## For merchants — the **Chargebacks** tab

Dashboard › **Chargebacks** (people with the permission _View chargebacks_). It lists the disputed payments of the mode you are in (Test or Live), newest first.

- **Filters**: search (customer e-mail, payment id or chargeback id), status, reason, currency, the date it opened and an amount range. _Needs response only_ is your to-do list.
- **The strip on top** shows how many need your response (with the nearest deadline), how many are under review, won and lost.
- **What happened to the money.** When a chargeback opens, the disputed amount is **taken from your balance at once**. If it is decided in your favour it comes back; if not, it stays debited. The
  balance can go below zero if you had already withdrawn that money: withdrawals wait until it is positive again.
- **You must answer every chargeback before its deadline (7 days).** Open it and choose:
  - **Contest** — explain why it should be reversed (at least 20 characters). What helps: proof of delivery or of the service, messages with the customer, the terms they accepted, signs the cardholder
    was really there (authentication, earlier undisputed payments).
  - **Accept** — you do not contest it; the amount stays debited. An explanation is optional.
    You can improve your answer until it is decided. A late answer is still taken, marked as late. Staff read what you write and use it with the card network; write plain text, no secrets.
- A payment with a chargeback **cannot be refunded** while the chargeback is open or lost.
- **Notifications**: the bell, a banner on every page while something needs your answer, and an e-mail to the owner and to the people who may answer.
- **Test mode**: on a succeeded test payment (Payments), **Simulate a chargeback** creates one so you can try answering it. It is decided on the spot (contested → won, accepted → lost).

Permissions ([team.md](team.md)): _View chargebacks_ to look, _Answer chargebacks_ to answer and to simulate. Presets: Analyst and Support can look, Finance can answer, Full access can do both.

## For staff — `/admin` › **Chargebacks**

Permissions: `chargebacks:read` (look) and `chargebacks:manage` (act; needs the step-up because a decision moves money).

- **List** every merchant's chargebacks. Filters: mode, status, reason, source (provider / staff / simulation), answered or not, overdue or not, merchant (account id), e-mail (customer or merchant), dates, amount.
- **Detail**: the merchant and its **signals**, the customer's history across the platform, the payment, **the merchant's answer** (contest or accept, who, when, the text), and the whole timeline with **internal notes** (never shown to the merchant).
  - _Chargeback rate_ = chargebacks in the last 90 days per payment in the same window (1 % = 100 basis points). Around 1 % deserves attention, 2 % or more is serious.
  - _Same customer_ shows payments, chargebacks and merchants for that e-mail across the platform: a customer who already charged back elsewhere is a fraud signal.
- **Register a chargeback** the provider reported outside the webhook (payment id, reason, optional amount, optional note). The merchant is notified and the amount is debited.
- **Record the decision** (Won / Lost) once the card network has decided: Won credits the amount back, Lost keeps it debited. Optional internal note. Final.
- **Add an internal note** at any time.
- Typical use: sort by _Not answered_ and _Overdue_ to chase merchants; open a chargeback to compare the merchant's explanation with the customer's history; build the appeal from the merchant's text and notes; record the outcome.

## Operations

- **Webhook**: subscribe the card provider's endpoint to `charge.dispute.created` and `charge.dispute.closed` (the Acquirer tab shows the URL). Provider disputes are deduplicated by event id and by the provider's dispute id.
- **MB WAY**: the partner's reversals are not read after payment; register them by hand.
- **Pix (the MED)**: when the Pix partner reports that the customer's bank took a payment back (dispute, chargeback request or chargeback), a chargeback of source `provider` is opened **by itself** (reason `fraudulent`,
  the whole payment), debited at once, and the Pix state becomes `med` ([pix.md](pix.md), [ADR-0032](adr/0032-pix-brl.md)). The merchant answers it like any other; staff record the decision. One chargeback per payment: a
  second report of the same MED changes nothing. A refund in progress is not affected; a payment with an open chargeback cannot be refunded.
- **Audit**: `chargeback.opened | responded | response_updated | won | lost` (merchant side) and `admin.chargeback.won | lost | note` (staff). The audit never contains the text anyone wrote.
- **Not included yet**: evidence files, the dispute fee, webhook events to merchants, automatic handling of a missed deadline.

## For developers

`shared/src/chargebacks.ts` (contract) · `backend/src/modules/chargebacks/` (service, routes, DTOs) · `backend/src/modules/admin/chargebacks*.ts` (staff) · `backend/src/db/migrations/0017_chargebacks.ts`
· ledger types `chargeback` and `chargeback_reversal` · provider events in `modules/gateway/stripe.ts` (`normalizeEvent`) and `modules/checkout/service.ts` (`applyDisputeOpened/Closed`)
· mails `lib/chargeback-mails.ts` · notices `modules/notifications/system.ts`. Tests: `chargebacks.test.ts`, `chargebacks-provider.test.ts`.
