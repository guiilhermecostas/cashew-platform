# ADR-0027 — Webhook logs, per-endpoint retry policy and test events

**Status:** Accepted

**Context.** A merchant integrating webhooks could send a bare "test event" and see a one-line outcome of the last attempt. They could not see what their own
server answered, could not choose how often a failed delivery is retried (every endpoint used the same 8-attempt schedule, the first retry after a minute), and
could only test connectivity, not their handling of a payment or a payout. Support questions about "why did my webhook fail" had no answer in the product.

**Decision.**

- **A log per attempt** (`webhook_attempts`, migration `0016`): one row per attempt with the time, status, duration, error code and — when the server answered —
  its content type, the `Location` of a redirect and the first 2 000 characters of a **text** body. The dashboard's eye opens a delivery with the request (URL,
  headers, the exact event) and every attempt. The answer is a **third party's text**, so it is cut by characters, kept only if it is text, stripped of control
  characters and bidirectional overrides, stored as text and shown as plain text. Only `Content-Type` and `Location` are kept from the headers. The table is
  append-only for the application role (SELECT and INSERT only), bounded by CHECK constraints, and removed with its delivery (cascade, 30-day retention).
  The signature and the secret never appear: the request preview shows the header's shape only.
- **Retry policy per endpoint** (`webhooks.retry_max_attempts` 1–8, default 8; `retry_delay_seconds` NULL = the progressive schedule, or a fixed wait of 30 s to
  24 h). Defaults reproduce the old behaviour, so nothing changes for an endpoint nobody edits. The floor of 30 s keeps a failing endpoint from being hammered;
  the per-endpoint concurrency cap, the 20-in-a-row auto-disable and the 8-attempt ceiling still bound the load. A fixed wait is exact (no jitter: it is what the
  merchant chose); the progressive schedule keeps its ±10 % jitter. A change applies to what is waiting (the current wait and a lower number of attempts) and to
  deliveries created later (a higher number); bounds are enforced by the Zod schema and by database CHECKs.
- **Test events with a choice.** The connection test stays (any endpoint). New: **samples** of the five real events, the same shape (validated by the same schema as
  real events), flagged `simulated: true`, with ids and text that say "sample", **for test-mode endpoints only**, single attempt, and neither counted towards
  auto-disabling nor resetting the counter. Nothing is booked. A live endpoint is never handed something that looks like a payment.
- **Filters** on the log (`status`, `type`), scoped to the account and the endpoint like every other webhook read.

**Consequences.**

- Production needs migration `0016` applied before the deploy (new columns have defaults; the new table is empty).
- Deliveries made before the migration have no attempt rows: their detail shows the delivery's own last result and no attempt blocks.
- Receivers should ignore events with `simulated: true`; the documentation says so.
- Storing the answer means storing text a merchant's server chose to send. It is the merchant's own data, bounded, and never rendered as markup.
