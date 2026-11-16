# Outbound webhooks (merchant delivery)

Cash.ew sends a **signed HTTPS request** to the merchant's endpoints when something happens in their account. This page is the reference for
engineers: architecture, the outbox, the signature, the retry policy and the security model. The merchant-facing text lives in the dashboard
(Developers → Documentation → Webhooks) and is generated from the same constants (`shared/src/webhooks.ts`), so numbers cannot drift.

> Not to be confused with the **inbound** processor webhook (`POST /webhooks/stripe/:mode`, see [`payments.md`](payments.md)): that one tells
> _us_ that a card was charged. This one tells the _merchant_ what we booked.

## Events and the data model

| Event               | Fires when                                                                      | `data.object`                                                                                                |
| ------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `payment.succeeded` | a card attempt succeeded (payment row created, or flipped `failed → succeeded`) | payment session (same shape as `GET /v1/payment-sessions/:id`, `status: "succeeded"`, + `failureCode: null`) |
| `payment.failed`    | a card attempt was declined (payment row created with `failed`)                 | payment session, `status: "failed"`, `failureCode`                                                           |
| `payment.refunded`  | money was refunded (full or partial; each refund fires once)                    | refund (`id: ref_…`, `amount`, `totalRefunded`, `fullyRefunded`)                                             |
| `payout.paid`       | a payout reached `paid`                                                         | payout (`object: "payout"` + the `/api/payouts` DTO)                                                         |
| `payout.failed`     | a payout reached `failed` (ledger-only payouts do not fail yet)                 | payout                                                                                                       |
| `webhook.test`      | only from "Send test event" (the connection test); never subscribed             | `{ object: "webhook_test", message }`                                                                        |

The data-model rule of ADR-0010 applies: a **payment** exists only once a card attempt has an outcome. An unpaid checkout link is a _session_
(`open` / `expired`) and produces **no event**. The word "pending" never describes a payment; payouts legitimately have `pending`.

Envelope (key order is part of the contract): `{ id: "evt_…", object: "event", type, apiVersion: "2026-11-01", mode, createdAt, [simulated: true,] data: { object } }`.
`simulated: true` exists only on events sent from **Send test event** (see below); a real event never has the field.
It is white-label like `/v1`: no processor names or ids, and signing secrets use Cash.ew's own `cwhs_` prefix. Secrets created before that prefix
existed (`whsec_…`) keep working: the whole stored string is the HMAC key.

## Architecture: transactional outbox

```
 payment / refund / payout state change ── one DB transaction ──▶ webhook_events (1 row: the exact JSON that will be sent)
   (checkout service, recordPayment,                              webhook_deliveries (1 row per subscribed, enabled endpoint of the
    refundPayment, advancePayout)                                   SAME account and mode, status = scheduled, next_attempt_at = now)
                                                                     │
 dispatcher (setInterval 5 s, unref'd, cleared on close)             ▼
   claim:  UPDATE … SET attempt = attempt + 1, next_attempt_at = now + lease(60 s)
           WHERE id = ? AND status = 'scheduled' AND next_attempt_at <= now  RETURNING   ← atomic: one winner per attempt
   send:   sign "<t>.<body>" with every ACTIVE secret → WebhookSender (egress rules below) → record the outcome
```

- **Atomicity.** `emit*` (in `modules/webhooks/events.ts`) only writes rows, inside the caller's transaction: an event exists iff the change
  was committed; a rolled-back payment emits nothing; replayed provider events are no-ops _before_ they reach the emit call.
- **Fairness.** Due work is looked at per endpoint (oldest first); each endpoint has at most 2 requests in flight and a tick launches at most
  50 attempts, so one slow or backlogged endpoint cannot starve the others.
- **At-least-once.** A crash after the receiver answered but before the outcome was written leaves the row leased (`next_attempt_at` = lease
  end); it is sent again later. Receivers must dedupe on the event id. Ordering is not guaranteed (retries interleave).
- **Payout events** fire from `advancePayout` when the lazily-persisted status reaches `paid` / `failed`; the 60 s sweep in `app.ts` runs it for
  every account, so the event does not depend on someone opening the payouts page.

Files (`backend/src/modules/webhooks/`): `events.ts` (outbox writes, payload builders) · `dispatcher.ts` (claim, send, record, retry, auto-disable,
retention) · `signing.ts` (the specification, plus a reference verifier) · `sender.ts` (`WebhookSender` interface + the real HTTP sender) ·
`ssrf.ts` (URL policy, send-time resolution) · `secrets.ts` · `dto.ts` · `routes.ts` (dashboard API). The sender is injected through
`ctx.webhookSender`; tests use a fake and never touch the network, and drive the dispatcher with an explicit clock (`app.webhooks.tick(now)`).

## Signature

```
header   Cash.ew-Signature: t=<unix seconds>,v1=<hex>[,v1=<hex>]
v1       = hex( HMAC-SHA256( key = signing secret (UTF-8), message = "<t>.<raw request body>" ) )
```

Receivers must: parse the header; recompute over the **raw bytes** (never re-serialised JSON); compare in constant time against every `v1`; reject
if `|now − t| > 300 s`; dedupe on `Cash.ew-Event-Id`. During a rotation the header carries one `v1` per active secret (current first).
`WEBHOOK_TEST_VECTORS` in `shared/src/webhooks.ts` are asserted against `signing.ts` in `test/webhooks-signing.test.ts` and rendered in the
documentation, which therefore cannot drift from the signer.

Other headers: `Content-Type: application/json`, `User-Agent: Cash.ew-Webhooks/1.0`, `Cash.ew-Event-Id`, `Cash.ew-Event-Type`, `Cash.ew-Delivery-Attempt` (1-based).
The timestamp changes on every attempt; the body (and event id) never does.

## Delivery and retry policy

| Rule         | Value                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Success      | any `2xx`. Everything else is a failure: `3xx` (redirects are **never** followed), `4xx`, `5xx`, timeout (10 s), DNS, TLS, blocked address                                                                                                                                                                                                                                                                 |
| Attempts     | **configurable per endpoint** (ADR-0027): 1 to 8 in total (1 = never retry; default 8). Wait after attempt n: the progressive schedule (default: 1 min, 5 min, 30 min, 2 h, 6 h, 12 h, 24 h, each with ±10 % jitter) **or one fixed wait** the endpoint chose, 30 s to 24 h, exactly that long (e.g. 30 s). A change applies to events sent from then on; fewer attempts also end deliveries still waiting |
| Auto-disable | 20 deliveries in a row that failed for good → `enabled = 0`, `disabled_reason = consecutive_failures`, audit `webhook.auto_disabled`, queued deliveries are given up. A success resets the counter; re-enabling clears it                                                                                                                                                                                  |
| Test event   | one attempt, no retries, flagged `simulated`, does not touch the failure counter (a failing one never counts, a successful one never resets it), works on a disabled endpoint                                                                                                                                                                                                                              |
| Resend       | same event (same id and body) as a new delivery with the endpoint's policy (a test event stays one attempt); refused (409) while the endpoint is disabled                                                                                                                                                                                                                                                  |
| Retention    | events and deliveries are deleted after 30 days (60 s sweep)                                                                                                                                                                                                                                                                                                                                               |
| Size         | payload ≤ 64 KB (practically ~1 KB); the response body is read up to 4 KB; of a TEXT answer the first 2 000 characters are kept in the attempt log (see below), never logged elsewhere                                                                                                                                                                                                                     |
| Limits       | 5 endpoints per account and mode                                                                                                                                                                                                                                                                                                                                                                           |

The result of an attempt is stored as `response_status`, `duration_ms` and a **short fixed error code** (`http_error`, `redirect_not_followed`,
`timeout`, `connection_failed`, `dns_failed`, `tls_error`, `blocked_address`, `invalid_url`, `payload_too_large`, `endpoint_disabled`,
`internal_error`), never raw text from the receiver.

### Test events

`POST /api/developers/webhooks/:id/test` with `{ type }` (default `webhook.test`):

- **`webhook.test`**, the connection test: proves the endpoint is reachable and that its signature check works. Allowed on every endpoint, test or live.
- **Samples** of `payment.succeeded`, `payment.failed`, `payment.refunded`, `payout.paid`, `payout.failed`: the real shape, field by field (the same schema as a
  real event), so a merchant can check that their code parses, verifies and answers each one. **Test-mode endpoints only** (409 otherwise): a live endpoint
  must never be handed a "payment" that someone might fulfil. Every sample is marked `simulated: true`, its ids contain `sample`, its description and
  metadata say it is a test, and nothing is booked (no payment, no ledger entry). Single attempt, no retries, never counted as a failure.
- The merchant's code should ignore (or only log) events with `simulated: true`: they describe nothing that happened.

### The log (the eye) and what is stored of the answer

Every attempt of a delivery is a row in `webhook_attempts` (migration `0016`): when, HTTP status, duration, error code and, when the server answered, its
**content type**, the **`Location`** of a redirect and the **first 2 000 characters of a text body**. `GET /api/developers/webhooks/:id/deliveries/:deliveryId`
returns the delivery with the request that was made (URL, headers with the signature shown only as `t=<timestamp>,v1=<signature>`, the exact event) and
all its attempts; the list takes `status` and `type` filters. The rules for what is stored of the answer (`response.ts`) are the security core of the
feature, because it is a third party's text:

- cut by **characters** (a multi-byte character is never split), at 2 000; marked `truncated` when more existed;
- **text only**: an answer declared as an image, a compressed stream or a PDF, or containing NUL bytes, keeps its content type and no body;
- control characters, NUL and the bidirectional overrides (which can make text read differently from how it is stored) are removed; markup is **not**
  altered, it is text, and the dashboard shows it as **plain text** (never HTML, never linkified);
- the only headers kept are `Content-Type` and `Location`: no cookies, tokens or server banners;
- the table is **append-only** for the application role (no UPDATE or DELETE privilege), bounded by CHECK constraints, and goes with its delivery, event and
  endpoint (ON DELETE CASCADE), so the 30-day retention covers it. Reads are scoped to the account **and** the endpoint (foreign ids are 404).

## Security model

**Egress (SSRF, DNS rebinding).** The URL is validated when saved (`webhookUrlProblem`) and **again at send time**: `resolveTarget` resolves the
hostname itself, rejects the whole name if _any_ answer is loopback / private / link-local / CGNAT / multicast / metadata / IPv4-mapped /
NAT64 / 6to4 / unique-local, and the sender connects to that **validated IP** (`host: ip`, with `servername` and the `Host` header kept as the
original name, so SNI and the certificate check still use the hostname). There is no second DNS lookup, so the answer cannot change between
check and connect. TLS ≥ 1.2, certificates always verified, no redirects, no connection pooling, one deadline (10 s) over DNS + connect +
response. Ports: 443 and 8443 only. Credentials in URLs are refused. Literal IPs are checked like resolved ones.

**Local development.** `WEBHOOK_ALLOW_PRIVATE_TARGETS=true` (default `false`) accepts `http://localhost`, `127.0.0.0/8` and `[::1]` on any port, both
when saving and when sending. It only matters outside production: `loadEnv` **throws at boot** if it is set in production, and the policy
ignores it when `isProd` (two locks). It never opens private networks, link-local or metadata addresses, and a hostname that resolves to a loopback
address is still blocked (only the literal `localhost` / loopback IPs count). Alternatively use a tunnel (ngrok, Cloudflare Tunnel).

**Secrets.** `cwhs_` + 256 random bits, shown **once** (creation and rotation), stored AES-256-GCM encrypted with the field-encryption key and
`webhook:<id>` as AAD (`webhook:<id>:previous` for the previous secret), never returned by a list, audited without value, never logged. Decrypted
only in memory while signing. **Rotation** (`POST /api/developers/webhooks/:id/rotate-secret`, step-up re-authentication required): the previous
secret keeps signing for 24 h next to the new one (two `v1` values), then drops out; rotating again inside the window replaces the older one.

**Dashboard API.** Session + CSRF + Origin like every `/api` route, `.strict()` Zod bodies, account-scoped statements (foreign ids → 404 on every
route, including delivery and event ids of other endpoints), rate limited (create 20/h, rotate 10/h, test 30/h, resend 60/h), audited
(`webhook.created | updated | deleted | secret_rotated | test_sent | resent | auto_disabled`; `updated` carries the new retry policy, `test_sent` the event type). Live endpoints need approved KYC and a recent
password confirmation, like live API keys. Endpoints are per mode (`webhooks.mode`); a test payment can never reach a live endpoint.

## Known limits / follow-ups

- Delivery runs in the API process. Several processes are safe (atomic claims on PostgreSQL), so the API can run on more than one instance; a dedicated
  worker is a possible later step. A durable queue is not needed until volume demands it.
- No per-endpoint signing-algorithm choice, no IP allow-list for merchants (our egress IPs are not fixed), no mTLS.
- `payout.failed` has no producer yet (payouts are ledger-only and never fail); the event is wired for when they can.
- A `payment_session.expired` event was deliberately left out: an expired link is not a payment (ADR-0010) and polling `GET /v1/payment-sessions/:id` covers it.
