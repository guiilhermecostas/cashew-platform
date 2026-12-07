# ADR-0046: The id of a sale

Status: Accepted (2026-12-07)

## Context

A sale was known to the merchant by `pay_` + 22 base64url characters, and the dashboard, the API, the webhooks and the hosted checkout link all use that id.
The processors (the card processor, the Pix partner, MB WAY) each have their own reference for the same sale. Those references are ours to keep (support,
reconciliation: a sale the partner shows as approved must be found from its code), but they belong to the supplier, not to the merchant.

## Decision

1. **The public id of a sale** (the payment and the session that creates it share it) is `cashew_id_` + 15 random letters and digits (A-Z, a-z, 0-9).
   Fifteen symbols out of 62 are about 89 bits: it cannot be guessed, so the hosted checkout link built from it stays a capability (ADR-0010 rules on
   unguessable ids still hold). It is drawn from the system's random bytes without modulo bias (`newSaleId`, `backend/src/lib/ids.ts`). The shape and the
   regular expressions live in one place, `shared/src/sale-id.ts`, which both the server and the dashboard read.
2. **Sales made before this change keep their `pay_` id.** Ids are primary keys that links, webhooks and merchants' own records already point to, so they are
   never rewritten; both shapes are accepted wherever an id is read (`PAYMENT_ID_RE`), and only the new one is generated.
3. **The supplier's reference is stored and never shown to a merchant.** No merchant contract (`PaymentSchema`, the session, the events, the CSV, the
   e-mails) carries it. Staff see it in the admin Payments list (`provider`, `providerRef`) and can search a sale by it (exact, case-insensitive), which is
   how a sale the partner reports is matched to ours. A test asserts that the reference of a sale appears nowhere in the merchant's responses.
4. Test events (`Send test event`) use a sale id of the new shape, marked `sample`, so a merchant's code that checks the shape is exercised by them.

## Consequences

- A merchant whose code validates `pay_` + 22 characters must also accept `cashew_id_` + 15 (the docs, the playground and the example server do).
- There is no migration: the database column is plain text. Sales are told apart by the shape of the id alone.
- A collision of two random ids would be refused by the primary key; at 89 bits it is not a practical event.
