import { SANDBOX_SCENARIOS, SUPPORT_EMAIL } from '@cashew/shared';
import type { DocSection } from './model';
import { POLL, REQ, RES, RETRY_429, SMOKE_TEST, curlWithHeaders, sampleOf } from './examples';

export interface ErrorRow {
  status: number;
  code: string;
  when: string;
}
/** Verified against backend (checkout/v1-routes.ts, plugins/api-key.ts) and docs/api.md. */
export const ERROR_ROWS: ErrorRow[] = [
  {
    status: 400,
    code: 'validation_error',
    when: 'The body, query or header is invalid. `fields` says which field and why: amount below the minimum, unsupported currency, unknown property, bad Idempotency-Key.',
  },
  {
    status: 400,
    code: 'mbway_phone_invalid',
    when: 'MB WAY: the phone is not a Portuguese mobile number (9 digits starting 91, 92, 93 or 96).',
  },
  { status: 400, code: 'mbway_tax_id_invalid', when: 'MB WAY: the NIF is not a valid 9-digit Portuguese tax number.' },
  { status: 400, code: 'mbway_currency_must_be_eur', when: 'MB WAY exists only in EUR: you asked for it with another currency.' },
  { status: 400, code: 'pix_currency_must_be_brl', when: 'Pix exists only in BRL: you asked for it with another currency.' },
  { status: 400, code: 'brl_requires_pix', when: 'BRL is paid only with Pix: you asked for BRL with another method (a card or MB WAY).' },
  { status: 400, code: 'pix_tax_id_invalid', when: 'Pix: the CPF or CNPJ is not valid (wrong length or wrong check digits).' },
  { status: 400, code: 'pix_phone_invalid', when: 'Pix: the phone is not a Brazilian mobile number with area code.' },
  {
    status: 401,
    code: 'invalid_api_key',
    when: 'The Authorization header is missing or malformed, or the key is unknown or revoked. Keys sent in the URL are always refused.',
  },
  { status: 403, code: 'kyc_required', when: 'You used a live key but your account has not passed identity verification (KYC) yet.' },
  {
    status: 403,
    code: 'account_blocked',
    when: `Your account was blocked by Cash.ew, so every call is refused (test and live keys) until it is unblocked. Do not retry: contact ${SUPPORT_EMAIL}.`,
  },
  {
    status: 404,
    code: 'not_found',
    when: 'No such payment session in the mode of your key (test and live data never mix), or the id is malformed.',
  },
  {
    status: 409,
    code: 'idempotency_conflict',
    when: 'The Idempotency-Key was already used with a different request, or a request with this key is still being processed.',
  },
  {
    status: 409,
    code: 'payment_not_refundable',
    when: 'The payment has not succeeded, is already fully refunded, the amount exceeds what is left to refund, the refund could not be processed, or it is an MB WAY payment (those cannot be refunded through the API), or a Pix payment that is being refunded or has a chargeback open.',
  },
  { status: 429, code: 'rate_limited', when: 'Too many requests. Wait for the number of seconds in the Retry-After header, then retry.' },
  {
    status: 500,
    code: 'internal_error',
    when: 'Something went wrong on our side. Safe to retry (use an Idempotency-Key when creating sessions).',
  },
  {
    status: 502,
    code: 'processor_unavailable',
    when: 'The card processing service failed or is unreachable. Nothing was created; safe to retry.',
  },
  {
    status: 503,
    code: 'payments_unavailable',
    when: 'Card payments are not enabled for this mode yet.',
  },
  {
    status: 503,
    code: 'processor_unavailable',
    when: 'MB WAY could not be reached. Nothing was created; safe to retry (with the same Idempotency-Key).',
  },
  {
    status: 503,
    code: 'payments_unavailable',
    when: 'MB WAY or Pix is not switched on for live mode on your account yet: ask support. Test mode is not affected.',
  },
  {
    status: 503,
    code: 'processor_unavailable',
    when: 'Pix could not be reached. Nothing was created; safe to retry (with the same Idempotency-Key).',
  },
];

export const GO_LIVE_STEPS = [
  {
    title: 'Get approved (KYC)',
    text: 'Complete identity verification in the dashboard. Live mode and live keys unlock once your account is approved; until then live keys answer `403 kyc_required`.',
  },
  {
    title: 'Turn on two-step sign-in (MFA)',
    text: 'Protect the account that can create live keys and move money. Creating a live key asks you to confirm your password again.',
  },
  {
    title: 'Create a live key',
    text: 'Switch the header to **Live**, then Developers > API keys > Create key. Store it in your server’s secrets manager. It is shown once.',
  },
  {
    title: 'Test the whole flow first',
    text: 'Run create session, pay with a test card, read the result, refund, using a test key. Include a decline and a 3-D Secure card.',
  },
  {
    title: 'Switch your server to the live key',
    text: 'Change only the key (and your base URL if it differs). Everything else stays identical.',
  },
  {
    title: 'Check live with a small real payment',
    text: 'Pay a small amount with a real card, confirm it appears under Payments in Live mode, then refund it if you like.',
  },
];

export const operateSections = (base: string): DocSection[] => [
  {
    id: 'test-mode',
    title: 'Test mode & test cards',
    lead: 'Build and test the whole flow with test keys. No real money ever moves in test mode.',
    blocks: [
      {
        t: 'callout',
        tone: 'warn',
        title: 'Test mode — no real money moves',
        text: 'Use `sk_test_…` keys and the cards below. Real cards are not accepted with test keys.',
      },
      { t: 'sub', id: 'test-keys', title: 'Test keys & the simulated checkout' },
      {
        t: 'ul',
        items: [
          '**Test keys**: create one under Developers > API keys while the header is on **Test**. Sessions created with it are test sessions and show up in the dashboard under **Test**.',
          'Test mode uses a separate ledger: balances, payments and refunds created with test keys are simulated and never mix with live money.',
          'Test payments never reach a card network and test withdrawals never move real funds.',
          `**Simulated checkout**: in test mode the checkout can run as a **Simulated checkout** when card processing is not configured in this environment. It is clearly labelled, has no card field, you pick an outcome (${SANDBOX_SCENARIOS.map((s) => s.replace(/_/g, ' ')).join(', ')}) and Cash.ew records it. Live mode never falls back to the simulator.`,
        ],
      },
      { t: 'sub', id: 'test-cards', title: 'Test cards' },
      { t: 'testcards' },
      { t: 'sub', id: 'test-mbway', title: 'Test MB WAY' },
      {
        t: 'p',
        text: 'MB WAY (Portugal, EUR) runs in a built-in **simulator** with test keys: no real phone is asked and no money moves. The phone number you send decides the outcome (approved, declined, expired, unavailable, rejected). See the full table of test numbers in [MB WAY (Portugal)](#mbway).',
      },
      { t: 'sub', id: 'test-pix', title: 'Test Pix' },
      {
        t: 'p',
        text: 'Pix (Brazil, BRL) runs in a built-in **simulator** with test keys: no bank is involved and no money moves. The CPF you send decides the outcome (paid, expired, MED, unavailable). See the full table of test numbers in [Pix (Brazil)](#pix).',
      },
      {
        t: 'mistakes',
        items: [
          'Using a real card number in test mode: it is declined. Use the test cards above.',
          'Using `4242…` in live mode: it is declined.',
        ],
      },
    ],
  },
  {
    id: 'webhooks',
    title: 'Getting the result: webhooks or polling',
    lead: 'How you learn that a customer paid: let Cash.ew call your server, or ask the API.',
    blocks: [
      {
        t: 'callout',
        tone: 'info',
        title: 'Webhooks are the recommended way',
        text: 'Cash.ew calls your server with a **signed** request when a payment succeeds, fails or is refunded. Verify the signature, then confirm the payment with the API. See the **Webhooks** group: start with [Webhooks overview](#webhooks-overview) and [Verify signatures](#webhooks-verify).',
      },
      {
        t: 'ul',
        items: [
          'Cash.ew confirms every result with the card network itself and records it on the session. You do not call or configure anything for that: the only thing that changes a payment’s `status` is Cash.ew’s own confirmation.',
          '**With webhooks:** register an endpoint under Developers > Webhooks. You receive `payment.succeeded` / `payment.failed` as they happen, and still confirm the payment with `GET /v1/payment-sessions/:id` before you ship.',
          '**With polling** (no public endpoint needed, or as a safety net): poll `GET /v1/payment-sessions/:id` until `status` is no longer `open`, or fetch it when the customer comes back to your `returnUrl`.',
          'The hosted checkout’s return page polls Cash.ew every 2 seconds for up to a minute and never trusts anything in the URL the customer arrives with.',
        ],
      },
      { t: 'request', caption: 'Poll for the result', sample: POLL },
      {
        t: 'mistakes',
        items: [
          'Fulfilling the order when the customer lands on your return page: always check `status` with the API first.',
          'Polling forever: stop after a bounded time and treat the payment as undecided; the session expires after 24 hours.',
        ],
      },
    ],
  },
  {
    id: 'errors',
    title: 'Errors',
    lead: 'Every error uses the same envelope. Use the HTTP status for flow control and the code for logic.',
    blocks: [
      { t: 'sub', id: 'envelope', title: 'The error envelope' },
      {
        t: 'code',
        caption: 'Error envelope',
        language: 'json',
        code: `{
  "error": {
    "code": "validation_error",
    "message": "Please check the highlighted fields.",
    "fields": { "amount": "Minimum amount is 50 (0.50)" },
    "requestId": "req_..."
  }
}`,
      },
      {
        t: 'p',
        text: '`fields` appears on validation errors and maps field names to messages. `requestId` identifies the request: include it when you contact support. Messages are safe to show to users.',
      },
      { t: 'sub', id: 'codes', title: 'All error codes' },
      {
        t: 'table',
        caption: 'Error codes',
        head: ['HTTP', 'code', 'When'],
        rows: ERROR_ROWS.map((e) => [String(e.status), `\`${e.code}\``, e.when]),
        collapsible: true,
        open: true,
      },
      { t: 'sub', id: 'invalid-api-key', title: '401 invalid_api_key' },
      { t: 'request', caption: 'A wrong or missing key (the placeholder is not a valid key)', sample: curlWithHeaders(REQ.balance) },
      { t: 'response', caption: 'What you’ll see', code: RES.invalidKey },
      { t: 'sub', id: 'validation-error', title: '400 validation_error' },
      { t: 'request', caption: 'Amount too small and an unsupported currency', sample: sampleOf(REQ.badAmount) },
      { t: 'response', caption: 'What you’ll see', code: RES.validation },
      { t: 'sub', id: 'not-found', title: '404 not_found' },
      { t: 'request', caption: 'A session id that does not exist in this mode', sample: sampleOf(REQ.missing) },
      { t: 'response', caption: 'What you’ll see', code: RES.notFound },
      { t: 'sub', id: 'idempotency-conflict', title: '409 idempotency_conflict' },
      { t: 'p', text: 'See [Idempotency & retries](#idempotency): the same `Idempotency-Key` with a different body.' },
      { t: 'sub', id: 'rate-limited', title: '429 rate_limited' },
      { t: 'p', text: 'Wait for the number of seconds in the `Retry-After` header, then retry. Do not retry in a tight loop.' },
      { t: 'request', caption: 'Retry on 429, honouring Retry-After', sample: RETRY_429 },
      { t: 'response', caption: 'What you’ll see', code: RES.rateLimited },
      {
        t: 'mistakes',
        items: [
          'Switching on the message text: messages can change, switch on `error.code`.',
          'Retrying a 400 or 404: fix the request instead. Only 429, 500, 502 and 503 are worth retrying.',
        ],
      },
    ],
  },
  {
    id: 'rate-limits',
    title: 'Rate limits',
    lead: 'Requests are limited per API key to keep the API fast for everyone.',
    blocks: [
      {
        t: 'ul',
        items: [
          '**100 requests per minute** per key across `/v1`, and **30 per minute** per key for creating payment sessions.',
          'MB WAY has one more limit: the **same phone number** can be asked at most **3 times per hour**, and one payment link at most 5 times per hour (so nobody can bother a customer’s phone). Pix has the same idea: the **same CPF or CNPJ** can ask for at most **10 codes per hour**, and one payment link for at most 5. Over the limit you get `429 rate_limited`.',
          'Requests with an invalid key are limited per IP address (30 per minute), so a leaked or mistyped key cannot be hammered.',
          'When you exceed a limit the API answers **429** with code `rate_limited` and a `Retry-After` header (seconds). Back off for that long; do not retry in a tight loop.',
          'Creating sessions is safe to retry when you send an `Idempotency-Key`.',
          'Polling a session every 2 to 5 seconds, for a bounded time, stays well within the limits.',
        ],
      },
    ],
  },
  {
    id: 'smoke-test',
    title: 'Smoke test',
    lead: 'One shell script that runs the whole flow end to end: create, print the checkout link, poll, refund.',
    blocks: [
      {
        t: 'p',
        text: 'Needs only `curl` and `jq`. Export `CASHEW_BASE_URL` and `CASHEW_SECRET_KEY` (a **test** key) in your shell, save the script as `smoke.sh`, then run `bash smoke.sh`.',
      },
      { t: 'code', caption: 'smoke.sh', language: 'bash', code: SMOKE_TEST(base) },
      {
        t: 'callout',
        tone: 'info',
        title: 'Also try MB WAY',
        text: 'Create an EUR payment with `"paymentMethod": "mbway"` and the test phone `910000001`, then read it twice: it goes from `awaiting_approval` to `succeeded`. See [Test MB WAY](#mbway).',
      },
      {
        t: 'callout',
        tone: 'info',
        title: 'Also try Pix',
        text: 'Create a BRL payment with `"paymentMethod": "pix"` and the test CPF `52998224725`, then read it twice: it goes from `pending` to `paid`. See [Test Pix](#pix/test).',
      },
      {
        t: 'mistakes',
        items: [
          'Running it with a live key: it would create a real payment session. Use a test key.',
          'Forgetting to pay: the script waits up to 3 minutes for you to open the link and pay.',
        ],
      },
    ],
  },
  {
    id: 'going-live',
    title: 'Going live',
    lead: 'Everything to check before taking real payments.',
    blocks: [
      { t: 'checklist', steps: GO_LIVE_STEPS },
      {
        t: 'callout',
        tone: 'info',
        title: 'Taking MB WAY payments?',
        text: 'MB WAY has to be switched on for your live account (ask support). Until then live MB WAY requests answer `503 payments_unavailable`. See [MB WAY (Portugal)](#mbway).',
      },
      {
        t: 'callout',
        tone: 'info',
        title: 'Taking Pix payments?',
        text: 'Pix has to be switched on for your live account (ask support). Until then live Pix requests answer `503 payments_unavailable`. See [Pix (Brazil)](#pix).',
      },
      {
        t: 'p',
        text: 'Cash.ew operates card processing for you: there is nothing to set up or configure on the card-processing side yourself.',
      },
    ],
  },
];
