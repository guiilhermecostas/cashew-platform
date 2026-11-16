# ADR-0029 — Chargebacks: a record of their own, answered by the merchant, followed by staff

**Status:** Accepted

**Context.** A customer's bank can take a payment back (a chargeback). The platform had no model for it: a payment is only `succeeded`, `failed` or `refunded` (ADR-0010), the
MB WAY partner's reversals were only flagged for staff, and nothing recorded what the merchant had to say. The owner wants merchants to see their chargebacks in one place, to be
**obliged to answer every one**, and staff to follow all of them — whose they are, what the merchant answered — to spot fraud, understand each operation and appeal.

**Decision.**

- **A chargeback is its own record, never a payment status.** Table `chargebacks` (migration `0017`): one per payment (UNIQUE), the disputed amount (up to the payment's), a neutral
  `reason` (fraudulent, unrecognized, product_not_received, product_unacceptable, duplicate, subscription_canceled, credit_not_processed, general), its `source` (`provider`, `staff`
  or `simulation`), the provider's dispute id (deduplication), a status `needs_response → under_review → won | lost`, the deadline (`respond_by`, 7 days after it opens) and the
  merchant's answer. The payment keeps `succeeded`; reports and the payments data model do not change.
- **The money moves with it, through the ledger, in the same transaction.** Opening a chargeback writes a `chargeback` debit of exactly the disputed amount, available at once (the
  money is taken back as the provider does); winning it writes a `chargeback_reversal` credit of the same amount; losing it keeps the debit. A balance may go below zero (the money
  was already withdrawn): it blocks withdrawals until positive again, as a refund can. **The database enforces it** (migration `0017` extends the ledger guard of `0011`): an entry needs a
  chargeback of the same account, mode and currency with the exact amount, one of each per chargeback, a reversal only for a WON one; and a guard trigger on `chargebacks` refuses a chargeback
  on a failed payment or above the payment's amount, changes to its identity, amount, reason or deadline, a status that goes backwards, and any change to a decided one.
- **Every chargeback must be answered, by a person, in the product.** The merchant either **contests** (an explanation of 20–4 000 characters, plain text) or **accepts** it. The answer can
  be improved until it is decided; every version is in the history; a late answer is taken and marked late; the deadline never decides anything on its own (staff see what is unanswered and
  overdue). Answering is allowed to a blocked account. A dashboard banner and a notification remind the merchant; the owner and the members who may answer are e-mailed.
- **Where chargebacks come from.** (1) The card provider's webhook (`charge.dispute.created` / `.closed`), normalised like every provider event and deduplicated by event id and by the
  provider's dispute id; the payment is found by the provider reference in the mode of the endpoint, and a currency or amount that does not fit is recorded as a mismatch for staff and
  changes nothing. (2) **Staff register** one (the provider reported it outside the webhook, or a provider that cannot send one). (3) In **test mode** the merchant can **simulate** one on a
  test payment, and it is decided on the spot (contested → won, accepted → lost) so the whole life can be tried. MB WAY reversals are still flagged for staff (the partner is only asked
  while a charge awaits approval); staff register them.
- **A payment with a chargeback is not refundable** while the chargeback is open or lost (a refund on top would pay the customer twice); after a win it is.
- **The provider's decision is recorded by staff** (`chargebacks:manage` + the step-up, because it moves money) or by the provider's webhook; once.
- **Staff see everything; the merchant sees what concerns them.** Staff list every chargeback with filters (merchant, e-mail, status, reason, source, answered, overdue, dates, amount) and
  open the detail: the merchant's answer, the whole history including **internal notes** (`visibility = staff`, never returned by the merchant API), the payment, and **signals** — the
  merchant's chargeback rate over 90 days and the same customer's payments, chargebacks and merchants across the platform (a card tester or a fraud ring shows there).
- **History is append-only** (`chargeback_events`, SELECT and INSERT only, ordered by an identity sequence). The audit trail records who did what with the facts (kinds, amounts, lateness,
  number of characters), **never the text the merchant or staff wrote**. Team access ([ADR-0026](0026-merchant-team-access.md)): `chargebacks:read` and `chargebacks:respond` (which implies read
  and payments); staff: `chargebacks:read` and `chargebacks:manage`.

**Out of scope (for now).** Evidence file uploads (the answer is text), the dispute fee, webhook events to the merchant (`chargeback.*`), automatic decision on a missed deadline, blocking
withdrawals while a chargeback is overdue, and sending the merchant's answer to the provider automatically (staff do it, then record the decision).

**Consequences.**

- Production needs migration `0017` applied before the deploy (new tables; two new ledger types; the ledger guard is replaced whole).
- The Stripe webhook endpoint must also subscribe to `charge.dispute.created` and `charge.dispute.closed`.
- Balances can now show a negative available amount after a chargeback on money already withdrawn.
