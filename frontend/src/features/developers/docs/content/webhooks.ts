import { WEBHOOK_API_VERSION, WEBHOOK_HEADERS, WEBHOOK_LIMITS, WEBHOOK_ROTATION_VECTOR, WEBHOOK_TEST_VECTORS } from '@cashew/shared';
import type { Block, DocSection, Param } from './model';
import { REQ } from './examples';
import { renderAll } from './requests';
import { OPENSSL_SNIPPET, VERIFY_SAMPLES, eventJson } from './webhooks-samples';

/**
 * The "Webhooks" group of the documentation (one topic per page). Every number comes from `WEBHOOK_LIMITS` / `WEBHOOK_*` in the shared
 * package, the same constants the API uses, and the signature test vectors are asserted against the real signer in the API's tests.
 */
const L = WEBHOOK_LIMITS;
const H = WEBHOOK_HEADERS;

function human(seconds: number): string {
  if (seconds < 3600) return `${seconds / 60} min`;
  if (seconds < 86_400) return `${seconds / 3600} h`;
  return `${seconds / 86_400} day`;
}
const RETRY_ROWS: string[][] = [
  ['1', 'Immediately (when the event happens)'],
  ...L.retryDelaysSeconds.map((s, i) => [String(i + 2), `${human(s)} after attempt ${i + 1} failed`]),
];

const ENVELOPE: Param[] = [
  {
    name: 'id',
    type: 'string',
    description: 'Unique event id (`evt_…`). The same event keeps the same id on every retry and resend: **use it to deduplicate**.',
  },
  { name: 'object', type: 'string', description: 'Always `"event"`.' },
  { name: 'type', type: 'string', description: 'What happened, e.g. `payment.succeeded`. See [Events](#webhooks-events).' },
  { name: 'apiVersion', type: 'string', description: `Version of this envelope. Currently \`"${WEBHOOK_API_VERSION}"\`.` },
  {
    name: 'mode',
    type: 'string',
    description: '`"test"` or `"live"`. Test events only go to test endpoints, live events only to live endpoints.',
  },
  {
    name: 'createdAt',
    type: 'string',
    description: 'When the event was created (ISO 8601, UTC). Not the time of delivery: retries keep it.',
  },
  {
    name: 'simulated',
    type: 'boolean',
    description:
      'Present, and `true`, **only** on events sent from **Send test event** (the connection test and the samples). They describe nothing that really happened: never ship, fulfil or book on one. Real events do not have this field.',
  },
  {
    name: 'data.object',
    type: 'object',
    description: 'The object the event is about: a payment session, a refund or a payout (see the tables below).',
  },
];
const PAYMENT_FIELDS: Param[] = [
  { name: 'id', type: 'string', description: 'The payment session id (`cashew_id_…`): the same id as in `GET /v1/payment-sessions/:id`.' },
  { name: 'object', type: 'string', description: '`"payment_session"`.' },
  { name: 'mode', type: 'string', description: '`"test"` or `"live"`.' },
  { name: 'amount', type: 'integer', description: 'Amount in minor units (cents): `2500` = 25.00.' },
  { name: 'currency', type: 'string', description: '`"USD"`, `"EUR"` or `"BRL"`.' },
  { name: 'status', type: 'string', description: '`succeeded` for `payment.succeeded`, `failed` for `payment.failed`.' },
  { name: 'description', type: 'string | null', description: 'What you sent when you created the session.' },
  { name: 'customerEmail', type: 'string | null', description: 'The customer e-mail you provided, if any.' },
  { name: 'metadata', type: 'object', description: 'Your own key/value data from the session: the easiest way to find your order.' },
  { name: 'checkoutUrl', type: 'string', description: 'The hosted checkout page of this session.' },
  { name: 'expiresAt', type: 'string', description: 'When the session stops being payable (ISO 8601).' },
  { name: 'createdAt', type: 'string', description: 'When the session was created (ISO 8601).' },
  {
    name: 'failureCode',
    type: 'string | null',
    description: 'Why the card was declined (`card_declined`, `insufficient_funds`, `expired_card`). `null` unless the payment failed.',
  },
];
const REFUND_FIELDS: Param[] = [
  { name: 'id', type: 'string', description: 'The refund id (`ref_…`).' },
  { name: 'object', type: 'string', description: '`"refund"`.' },
  { name: 'paymentId', type: 'string', description: 'The payment (session) that was refunded.' },
  { name: 'amount', type: 'integer', description: 'Amount of THIS refund, in minor units.' },
  { name: 'currency', type: 'string', description: '`"USD"`, `"EUR"` or `"BRL"`.' },
  { name: 'status', type: 'string', description: '`"succeeded"`.' },
  { name: 'totalRefunded', type: 'integer', description: 'Everything refunded on the payment so far, this refund included.' },
  { name: 'fullyRefunded', type: 'boolean', description: '`true` when the whole payment has now been refunded.' },
  { name: 'createdAt', type: 'string', description: 'When the refund was booked (ISO 8601).' },
];
const PAYOUT_FIELDS: Param[] = [
  { name: 'id', type: 'string', description: 'The payout id (`po_…`).' },
  { name: 'object', type: 'string', description: '`"payout"`.' },
  { name: 'mode', type: 'string', description: '`"test"` or `"live"`.' },
  { name: 'currency', type: 'string', description: '`"USD"`, `"EUR"` or `"BRL"`.' },
  { name: 'amount', type: 'integer', description: 'What left the balance, in minor units of `currency`. The fee is deducted from it.' },
  {
    name: 'status',
    type: 'string',
    description:
      '`paid` for `payout.paid`, `failed` for `payout.failed`. (A withdrawal also passes through `pending` and `in_transit`, and the merchant can `canceled` it while it is pending: that sends no event.)',
  },
  {
    name: 'destination',
    type: 'string',
    description: 'The destination wallet, masked: the network and the start and end of the address (never the full address).',
  },
  {
    name: 'network',
    type: 'string | null',
    description: 'The USDT network: `tron`, `ethereum`, `bsc`, `polygon` or `solana`. `null` for a simulated test withdrawal.',
  },
  {
    name: 'fee',
    type: 'integer',
    description: 'The flat fee in US cents, deducted from the amount. Frozen when the withdrawal was requested.',
  },
  { name: 'usdtAmount', type: 'integer', description: 'What is sent, in USDT cents (0.01 USDT): the amount in US dollars minus the fee.' },
  {
    name: 'exchangeRate',
    type: 'string | null',
    description: 'US dollars per 1 euro, e.g. `"1.0850"`, for a EUR balance (converted before the fee). `null` for USD.',
  },
  { name: 'txHash', type: 'string | null', description: 'The blockchain transaction hash, once the withdrawal is `paid`.' },
  { name: 'createdAt', type: 'string', description: 'When the withdrawal was requested (ISO 8601).' },
  {
    name: 'failureReason',
    type: 'string | null',
    description: 'Why a withdrawal failed (the whole amount, fee included, went back to the balance). `null` otherwise.',
  },
];

const retrieve = (base: string) => renderAll(REQ.retrieve, base);
const eventBlock = (type: Parameters<typeof eventJson>[0]): Block => ({
  t: 'response',
  caption: `${type}`,
  code: (base: string) => eventJson(type, base),
});

export function webhookSections(): DocSection[] {
  return [
    // ── 1 ────────────────────────────────────────────────────────────────────────────────────────────────────
    {
      id: 'webhooks-overview',
      title: 'Webhooks overview',
      lead: 'Cash.ew calls your server when something happens, and signs every request so you can prove it came from us.',
      blocks: [
        {
          t: 'p',
          text: 'A **webhook** is an HTTPS request that Cash.ew sends to a URL on your server: a payment succeeded, a payment failed, a refund was booked, a withdrawal was paid. You do not have to poll the API to find out. Every request is **signed with HMAC-SHA256**, so your server can check that it really came from Cash.ew and that nobody changed it on the way.',
        },
        { t: 'sub', id: 'how-it-works', title: 'How it works' },
        {
          t: 'ul',
          ordered: true,
          items: [
            'Something happens in your account: a card payment succeeds, for example. Cash.ew records the **event** in the same step that records the payment, so an event never exists for something that did not happen, and never gets lost.',
            'Cash.ew sends a `POST` with a JSON body to every **endpoint** you registered for that event, in the same mode (test or live).',
            `The request carries a \`${H.signature}\` header. Your server recomputes it from the **raw body** and your **signing secret**, and rejects the request when it does not match.`,
            'Your server answers with a `2xx` status **quickly**. Anything else (or no answer within 10 seconds) counts as a failure and is retried with backoff for about two days.',
          ],
        },
        {
          t: 'code',
          caption: 'The path of an event',
          language: 'text',
          code: `payment succeeds ─▶ event saved with the payment ─▶ signed POST to your endpoint ─▶ your 2xx
                                              │                                │
                                              └── not a 2xx? retry: 1 min, 5 min, 30 min, 2 h, 6 h, 12 h, 24 h`,
        },
        { t: 'sub', id: 'guarantees', title: 'What you can rely on' },
        {
          t: 'defs',
          items: [
            [
              'At-least-once delivery',
              'An event is delivered at least once; during retries or after a resend you can receive it more than once. Deduplicate on the event `id`.',
            ],
            [
              'No ordering guarantee',
              'Events can arrive out of order (a retry of an older event can land after a newer one). Never assume order; re-fetch the object when it matters.',
            ],
            [
              'Test and live are separate',
              'Endpoints belong to a mode. A test payment never reaches a live endpoint, and the other way round.',
            ],
            [
              'The same neutral objects as the API',
              'Payments are the same objects as `GET /v1/payment-sessions/:id`. Nothing in an event reveals how the card was processed.',
            ],
          ],
        },
        {
          t: 'callout',
          tone: 'info',
          title: 'A payment exists only once a card was charged',
          text: 'An open checkout link nobody paid is a session, not a payment, and produces **no event**. You get `payment.succeeded` or `payment.failed` when the customer’s card attempt has an outcome. Sessions that merely expire send nothing.',
        },
        {
          t: 'cta',
          text: 'Ready to try it? Add an endpoint and send a test event.',
          link: { to: '/developers?tab=webhooks', label: 'Open Webhooks' },
        },
      ],
    },
    // ── 2 ────────────────────────────────────────────────────────────────────────────────────────────────────
    {
      id: 'webhooks-setup',
      title: 'Set up an endpoint',
      lead: 'Register a public HTTPS URL, pick the events, and store the signing secret.',
      blocks: [
        { t: 'sub', id: 'dashboard-steps', title: 'In the dashboard' },
        {
          t: 'checklist',
          steps: [
            {
              title: 'Choose the mode',
              text: 'Switch Test / Live in the header. Endpoints are **per mode**: add a test endpoint first.',
            },
            {
              title: 'Add the endpoint',
              text: 'Developers > Webhooks > **Add endpoint**. Enter the HTTPS URL of your server and tick the events you want. A live endpoint needs approved identity verification and asks for your password.',
              link: { to: '/developers?tab=webhooks', label: 'Open Webhooks' },
            },
            {
              title: 'Copy the signing secret',
              text: 'It starts with `cwhs_` and is shown **once**. Put it in your server’s secret store (for example `CASHEW_WEBHOOK_SECRET`). If you lose it, roll it from the endpoint: you get a new one and the old one keeps working for 24 hours.',
            },
            {
              title: 'Send a test event',
              text: 'Press **Send test event** on the endpoint and choose what to send: a connection test, or (on a test endpoint) a sample of a real event. You see your server’s answer at once, and the request in the **Delivery log**.',
            },
          ],
        },
        { t: 'sub', id: 'url-rules', title: 'What the URL must look like' },
        {
          t: 'ul',
          items: [
            '`https://` with a certificate from a public authority (we verify it). Ports **443** and **8443** only.',
            'A **public** address. Private networks, `localhost`, loopback, link-local and cloud-metadata addresses are refused, both when you save the URL and again every time we send (we resolve the name ourselves and connect to a public IP).',
            'No credentials in the URL (`https://user:pass@…`). Authenticate requests with the signature, not with a secret in the address.',
            'We **never follow redirects**: a `301`/`302` answer counts as a failure. Register the final URL.',
          ],
        },
        { t: 'sub', id: 'limits', title: 'Limits' },
        {
          t: 'table',
          caption: 'Webhook limits',
          head: ['What', 'Limit'],
          rows: [
            ['Endpoints', `${L.maxEndpointsPerMode} per mode (test, live)`],
            ['Your answer', `a \`2xx\` within ${L.requestTimeoutSeconds} seconds`],
            ['Request body', `at most ${L.maxPayloadBytes / 1024} KB (events are about 1 KB)`],
            ['Delivery log', `kept ${L.retentionDays} days`],
            ['Attempts per event', `${L.maxAttempts} over about two days`],
          ],
        },
        { t: 'sub', id: 'local-development', title: 'Local development' },
        {
          t: 'p',
          text: 'Cash.ew cannot reach `http://localhost` on your laptop, and it refuses private addresses on purpose. Use a **tunnel** that gives your local server a public HTTPS URL, such as ngrok or Cloudflare Tunnel, and register that URL as a **test** endpoint:',
        },
        {
          t: 'code',
          caption: 'Expose a local server on port 3000',
          language: 'bash',
          code: `ngrok http 3000
# -> https://a1b2-203-0-113-7.ngrok-free.app   register https://a1b2-….ngrok-free.app/webhooks/cashew`,
        },
        {
          t: 'callout',
          tone: 'info',
          title: 'Running the Cash.ew API yourself in development?',
          text: 'Set `WEBHOOK_ALLOW_PRIVATE_TARGETS=true` in the API’s `.env`. Endpoints may then use `http://localhost:PORT` (and `127.0.0.1`, `[::1]`). It exists for local development only: the API **refuses to start** with it enabled in production, and it never opens private networks or metadata addresses.',
        },
        {
          t: 'mistakes',
          items: [
            'Registering a URL that redirects (for example `http` to `https`, or a trailing-slash redirect): the redirect is not followed and every delivery fails.',
            'Putting the live URL in a test endpoint or the other way round: test events never reach live endpoints.',
            'Pasting the secret in your source code or a chat: it is a password.',
          ],
        },
      ],
    },
    // ── 3 ────────────────────────────────────────────────────────────────────────────────────────────────────
    {
      id: 'webhooks-events',
      title: 'Events',
      lead: 'Every event type, when it fires and which object it carries.',
      blocks: [
        {
          t: 'table',
          caption: 'Event types',
          head: ['Event', 'Fires when', '`data.object`'],
          rows: [
            [
              '`payment.succeeded`',
              'A card was charged: the payment is `succeeded`. Also when a retry succeeds after a declined attempt on the same session.',
              'Payment session (`status: "succeeded"`)',
            ],
            [
              '`payment.failed`',
              'The customer’s card attempt was declined: the payment is `failed`. A later successful attempt on the same session sends `payment.succeeded`.',
              'Payment session (`status: "failed"`, with `failureCode`)',
            ],
            ['`payment.refunded`', 'A refund was booked, full or partial. One event per refund.', 'Refund'],
            ['`payout.paid`', 'A USDT withdrawal reached `paid`: it was sent, with its `txHash`.', 'Payout (`status: "paid"`)'],
            [
              '`payout.failed`',
              'A withdrawal reached `failed`: the amount went back to the balance.',
              'Payout (`status: "failed"`, with `failureReason`)',
            ],
            [
              '`webhook.test`',
              'Only when you press **Send test event** and choose the connection test. You do not subscribe to it.',
              'A short test message',
            ],
          ],
        },
        { t: 'sub', id: 'payments-vs-sessions', title: 'Payments versus sessions' },
        {
          t: 'p',
          text: 'A **payment** exists only once a card was charged, and it has an outcome: `succeeded` or `failed` (and later `refunded`). There is no “pending” payment. An unpaid checkout link is a **session** (`open` or `expired`) and sends no event; read it with `GET /v1/payment-sessions/:id`. If you need to react to an abandoned link, check your open sessions after their 24 hours.',
        },
        { t: 'sub', id: 'choosing-events', title: 'Choosing events' },
        {
          t: 'ul',
          items: [
            'Subscribe only to what you act on. A shop usually needs `payment.succeeded`, `payment.failed` and `payment.refunded`.',
            'An endpoint that is not subscribed to an event type never receives it.',
            'You can change nothing about a delivered event: to react to new types later, add them to a new endpoint.',
          ],
        },
        {
          t: 'defs',
          items: Object.entries({
            'payment.succeeded': 'fulfil the order (after re-fetching the payment, see [Handle events safely](#webhooks-safely)).',
            'payment.failed': 'tell the customer, offer another attempt.',
            'payment.refunded': 'update the order and your accounting.',
            'payout.paid': 'reconcile with the transfer on the blockchain (the `txHash`).',
          }).map(([k, v]) => [`\`${k}\``, v] as [string, string]),
        },
      ],
    },
    // ── 4 ────────────────────────────────────────────────────────────────────────────────────────────────────
    {
      id: 'webhooks-payloads',
      title: 'Event object & payloads',
      lead: 'The envelope every event shares, and a complete example for each type.',
      blocks: [
        { t: 'sub', id: 'envelope', title: 'The envelope' },
        {
          t: 'p',
          text: 'The request body is one JSON object. Its fields never change meaning within an `apiVersion`; new optional fields can appear, so **ignore fields you do not know**.',
        },
        { t: 'params', caption: 'Event envelope', rows: ENVELOPE },
        { t: 'sub', id: 'payment-succeeded', title: 'payment.succeeded' },
        eventBlock('payment.succeeded'),
        { t: 'sub', id: 'payment-failed', title: 'payment.failed' },
        eventBlock('payment.failed'),
        {
          t: 'params',
          caption: 'Payment session object (payment.succeeded and payment.failed)',
          rows: PAYMENT_FIELDS,
          collapsible: true,
          open: false,
        },
        { t: 'sub', id: 'payment-refunded', title: 'payment.refunded' },
        eventBlock('payment.refunded'),
        { t: 'params', caption: 'Refund object', rows: REFUND_FIELDS, collapsible: true, open: false },
        { t: 'sub', id: 'payout-paid', title: 'payout.paid' },
        eventBlock('payout.paid'),
        { t: 'sub', id: 'payout-failed', title: 'payout.failed' },
        eventBlock('payout.failed'),
        { t: 'params', caption: 'Payout object (payout.paid and payout.failed)', rows: PAYOUT_FIELDS, collapsible: true, open: false },
        { t: 'sub', id: 'webhook-test', title: 'webhook.test' },
        eventBlock('webhook.test'),
        {
          t: 'p',
          text: 'The dashboard shows the exact JSON of every event, with the answer of your server: **Delivery log > the eye**. Events sent from **Send test event** carry `"simulated": true` (the samples use ids that contain `sample`).',
        },
      ],
    },
    // ── 5 ────────────────────────────────────────────────────────────────────────────────────────────────────
    {
      id: 'webhooks-headers',
      title: 'Request headers',
      lead: 'What every webhook request carries besides the JSON body.',
      blocks: [
        {
          t: 'table',
          caption: 'Request headers',
          head: ['Header', 'Value'],
          rows: [
            ['`Content-Type`', '`application/json`'],
            ['`User-Agent`', `\`${H.userAgent}\``],
            [`\`${H.eventId}\``, 'The event id (`evt_…`), the same as `id` in the body. Handy for logs and deduplication.'],
            [`\`${H.eventType}\``, 'The event type, e.g. `payment.succeeded`.'],
            [
              `\`${H.attempt}\``,
              `Which attempt this is: \`1\` for the first, up to the attempts of the endpoint (${L.maxAttempts} unless you changed it). A resend starts again at \`1\`.`,
            ],
            [
              `\`${H.signature}\``,
              '`t=<unix seconds>,v1=<hex>` (more `v1=` values while a secret is being rolled). See [Verify signatures](#webhooks-verify).',
            ],
          ],
        },
        {
          t: 'code',
          caption: 'A request, as your server receives it',
          language: 'http',
          code: `POST /webhooks/cashew HTTP/1.1
Host: shop.example.com
Content-Type: application/json
User-Agent: ${H.userAgent}
${H.eventId}: evt_7Hf3Qm9xTb2LkP0vWd8RcA
${H.eventType}: payment.succeeded
${H.attempt}: 1
${H.signature}: t=1767225600,v1=753e588eb706d98d21277a4ab048bcbd81025055b09ce09f043c61bcccc116e6

{"id":"evt_7Hf3Qm9xTb2LkP0vWd8RcA","object":"event","type":"payment.succeeded", …}`,
        },
        {
          t: 'callout',
          tone: 'info',
          title: 'Header names are case-insensitive',
          text: 'HTTP header names are case-insensitive: your framework may give you `cash.ew-signature` in lower case. Look it up case-insensitively.',
        },
        {
          t: 'p',
          text: 'Do not use the `User-Agent` or the source IP to decide whether a request is genuine: both can be forged. **The signature is the only proof.**',
        },
      ],
    },
    // ── 6 ────────────────────────────────────────────────────────────────────────────────────────────────────
    {
      id: 'webhooks-verify',
      title: 'Verify signatures (HMAC-SHA256)',
      lead: 'Prove that a request came from Cash.ew and was not changed: the exact algorithm, test vectors and working code.',
      blocks: [
        {
          t: 'callout',
          tone: 'warn',
          title: 'Always verify before you trust a request',
          text: 'Anyone who knows your endpoint URL can send it a request. An unverified “payment succeeded” is not a payment. Verify the signature on **every** request, and reject it with `400` when it does not match.',
        },
        { t: 'sub', id: 'algorithm', title: 'The algorithm' },
        {
          t: 'ul',
          ordered: true,
          items: [
            `Read the \`${H.signature}\` header. It looks like \`t=1767225600,v1=<hex>\`: a Unix timestamp in seconds, and one or more \`v1\` signatures separated by commas.`,
            'Take the **raw request body**: the exact bytes you received, before any JSON parsing.',
            'Build the **signed payload** as a string: the timestamp, a dot, then the raw body: `"<t>.<raw body>"`.',
            'Compute `HMAC-SHA256` of the signed payload with your **signing secret** (the whole string including `cwhs_`, as UTF-8) and hex-encode it in lower case. That is the expected `v1`.',
            'Compare the expected value with **every** `v1` in the header using a **constant-time** comparison. One match is enough (there are several while you roll a secret).',
            `Reject the request when the timestamp is more than **${L.toleranceSeconds} seconds** away from your clock (replay protection), then **deduplicate on the event id**.`,
          ],
        },
        {
          t: 'code',
          caption: 'In one line',
          language: 'text',
          code: `signedPayload = t + "." + rawBody
v1            = lowercase_hex( HMAC_SHA256( key = signingSecret, message = signedPayload ) )
header        = "t=" + t + ",v1=" + v1          // more ",v1=…" while a secret is being rolled`,
        },
        { t: 'sub', id: 'raw-body', title: 'Use the raw body' },
        {
          t: 'callout',
          tone: 'bad',
          title: 'The #1 reason verification fails: a body parser got there first',
          text: 'The signature covers the exact bytes we sent. If your framework parses the JSON and you serialise it again, spaces, key order and escaping change and the signature no longer matches. Read the raw bytes, verify, and only then parse.',
        },
        {
          t: 'table',
          caption: 'Getting the raw body',
          head: ['Framework', 'How'],
          rows: [
            [
              'Express',
              '`express.raw({ type: "application/json" })` on the webhook route (before any `express.json()`); the body is a `Buffer`.',
            ],
            ['Flask / FastAPI', 'Flask: `request.get_data()` before `request.get_json()`. FastAPI: `await request.body()`.'],
            ['PHP', '`file_get_contents("php://input")`. Never use the already-decoded `$_POST`.'],
            ['Go `net/http`', '`io.ReadAll(r.Body)` (limit it with `http.MaxBytesReader`).'],
            ['Next.js / other', 'Disable the body parser for that route and read the request as text or bytes.'],
          ],
        },
        { t: 'sub', id: 'code', title: 'Working code' },
        { t: 'samples', caption: 'Verify a Cash.ew webhook', sample: VERIFY_SAMPLES },
        { t: 'sub', id: 'rotation', title: 'Secret rotation' },
        {
          t: 'p',
          text: `When you **roll** a secret, the old one keeps signing for **${L.rotationGraceHours} hours** next to the new one, so you can deploy without dropping an event. During that time the header has two signatures, and a request is genuine when **either** matches:`,
        },
        {
          t: 'code',
          caption: 'Header while a secret is being rolled',
          language: 'text',
          code: WEBHOOK_ROTATION_VECTOR.header,
        },
        {
          t: 'ul',
          items: [
            'Compare against every `v1`, as in the code above; deploy the new secret; after the window only the new one is sent.',
            'Rolling needs your password. Rolling again inside the window replaces the older secret.',
          ],
        },
        { t: 'sub', id: 'shell', title: 'Compute it by hand (debugging)' },
        {
          t: 'code',
          caption: 'openssl one-liner',
          language: 'bash',
          code: OPENSSL_SNIPPET,
        },
        {
          t: 'p',
          text: 'Use `printf` (not `echo`: it adds a newline) and the body exactly as received. If your hand-computed value matches the header but your code does not, your code is signing something other than the raw bytes.',
        },
        { t: 'sub', id: 'vectors', title: 'Test vectors' },
        {
          t: 'p',
          text: 'Run your verification against these known values. They are checked against Cash.ew’s real signer in its test suite, so they cannot drift from what we send.',
        },
        {
          t: 'table',
          caption: 'Signature test vectors (secret, timestamp, body, expected v1)',
          head: ['Case', 'Secret', 't', 'Body', 'Expected v1'],
          rows: WEBHOOK_TEST_VECTORS.map((v) => [v.name, `\`${v.secret}\``, String(v.timestamp), `\`${v.body}\``, `\`${v.signature}\``]),
        },
        {
          t: 'table',
          caption: 'Rotation vector (two secrets)',
          head: ['Current secret', 'Previous secret', 'Header'],
          rows: [
            [
              `\`${WEBHOOK_ROTATION_VECTOR.currentSecret}\``,
              `\`${WEBHOOK_ROTATION_VECTOR.previousSecret}\``,
              `\`${WEBHOOK_ROTATION_VECTOR.header}\``,
            ],
          ],
        },
        {
          t: 'p',
          text: 'With a fixed clock set to `t` (so the tolerance check passes) every vector must verify, and changing one character of the body must make it fail.',
        },
        { t: 'sub', id: 'calculator', title: 'Signature calculator' },
        { t: 'sigcalc' },
      ],
    },
    // ── 7 ────────────────────────────────────────────────────────────────────────────────────────────────────
    {
      id: 'webhooks-delivery',
      title: 'Delivery, retries & failures',
      lead: 'What counts as success, how often we retry, and what happens when your endpoint keeps failing.',
      blocks: [
        { t: 'sub', id: 'success', title: 'What counts as success' },
        {
          t: 'ul',
          items: [
            `A **\`2xx\` status within ${L.requestTimeoutSeconds} seconds**: delivered. We keep the first ${L.responseBodyMaxChars.toLocaleString('en-US')} characters of a **text** answer, with its status and content type, in your delivery log so you can see what your server said. Never put secrets or personal data in the body of your answers.`,
            'Anything else is a failure: `3xx` (**redirects are never followed**), `4xx`, `5xx`, a timeout, a connection or DNS error, a TLS or certificate error, or a blocked address.',
            'Answer `2xx` for events you do not care about: a `4xx` only makes us retry for days.',
          ],
        },
        { t: 'sub', id: 'retries', title: 'Retry schedule' },
        {
          t: 'table',
          caption: 'Attempts',
          head: ['Attempt', 'When'],
          rows: RETRY_ROWS,
        },
        {
          t: 'p',
          text: `A delivery gets **${L.maxAttempts} attempts** over roughly two days. Each wait has up to ±10% random jitter so retries do not arrive in lockstep. The body (and the event id) never changes between attempts; the timestamp in the signature does.`,
        },
        { t: 'sub', id: 'retry-settings', title: 'Retry settings per endpoint' },
        {
          t: 'p',
          text: `Each endpoint chooses how it is retried, in **Developers > Webhooks > Retry settings**, or when you add it (**Advanced: retries**). Two choices:`,
        },
        {
          t: 'table',
          caption: 'Retry settings',
          head: ['Setting', 'Choices', 'Default'],
          rows: [
            ['Attempts', `${L.retry.minAttempts} (never retry) to ${L.maxAttempts}, the first attempt included`, `${L.maxAttempts}`],
            [
              'Wait between attempts',
              `the progressive schedule above, or one fixed wait: ${L.retry.delayChoicesSeconds.map((x) => (x < 60 ? `${x} seconds` : human(x))).join(', ')}`,
              'progressive',
            ],
          ],
        },
        {
          t: 'ul',
          items: [
            `A fixed wait is exactly that long (for example: fails, try again after **30 seconds**, up to 3 attempts in total) and is never shorter than ${L.retry.minDelaySeconds} seconds. The progressive schedule keeps its small random jitter.`,
            'A change applies to events sent from then on. **Lowering** the attempts also applies to deliveries that are still waiting; raising them does not extend deliveries that already exist.',
            'Test events and samples are always a single attempt.',
            'The API: `PATCH /api/developers/webhooks/:id` with `{ "retry": { "maxAttempts": 3, "delaySeconds": 30 } }` (`delaySeconds: null` = progressive).',
          ],
        },
        { t: 'sub', id: 'disabling', title: 'When an endpoint keeps failing' },
        {
          t: 'ul',
          items: [
            `After **${L.autoDisableAfter} deliveries in a row** failed for good (all attempts used), the endpoint is **disabled automatically** and queued deliveries are given up. The dashboard shows why.`,
            'One successful delivery resets the counter.',
            'Fix your endpoint, press **Send test event**, then **Re-enable**. Events that happened while it was disabled are not replayed automatically: resend them from the **Delivery log**.',
            'You can also disable an endpoint yourself at any time.',
          ],
        },
        { t: 'sub', id: 'resend', title: 'Resend' },
        {
          t: 'p',
          text:
            'In the **Delivery log**, **Resend** sends the same event again (same id, same body, a fresh signature) to that endpoint and gives it the full retry policy. Delivery log entries are kept for ' +
            `${L.retentionDays} days.`,
        },
        { t: 'sub', id: 'ordering', title: 'Ordering and duplicates' },
        {
          t: 'ul',
          items: [
            'Events are **not ordered**. A retry of `payment.failed` can arrive after the `payment.succeeded` of a second attempt. Use the object’s current state, not arrival order.',
            'Events can be delivered **more than once**. Process each event id once.',
          ],
        },
      ],
    },
    // ── 8 ────────────────────────────────────────────────────────────────────────────────────────────────────
    {
      id: 'webhooks-safely',
      title: 'Handle events safely',
      lead: 'Answer fast, process each event once, and confirm money-related facts with the API.',
      blocks: [
        { t: 'sub', id: 'respond-fast', title: 'Answer fast, work later' },
        {
          t: 'p',
          text: `Verify the signature, save the event (or put it on a queue) and answer \`2xx\` **immediately**. Do the real work (e-mail, shipping, accounting) afterwards. A slow handler runs into the ${L.requestTimeoutSeconds}-second timeout and gets the event again.`,
        },
        { t: 'sub', id: 'idempotency', title: 'Process each event once' },
        {
          t: 'p',
          text: 'Delivery is at-least-once, so the same event can arrive twice. Store the event `id` (a unique column works well) and ignore ids you have already handled. Make your handler **idempotent**: shipping the same order twice must be impossible.',
        },
        {
          t: 'code',
          caption: 'Deduplicate with a unique constraint (SQL)',
          language: 'sql',
          code: `-- processed_events(id TEXT PRIMARY KEY, received_at TIMESTAMP)
INSERT INTO processed_events (id, received_at) VALUES ($1, now())
ON CONFLICT (id) DO NOTHING;
-- 1 row inserted  -> first time: handle the event
-- 0 rows inserted -> duplicate: answer 200 and do nothing`,
        },
        { t: 'sub', id: 'refetch', title: 'Re-fetch before you ship' },
        {
          t: 'p',
          text: 'An event tells you **something changed**; the API tells you **what is true now**. Before you fulfil an order or move money, read the payment from the API with your secret key and check `status` and `amount`. This also fixes out-of-order delivery.',
        },
        { t: 'request', caption: 'Fetch the payment named in the event', sample: retrieve },
        {
          t: 'ul',
          items: [
            'Fulfil only when `status` is `succeeded` **and** `amount` / `currency` match your order.',
            'Look your order up with your own data: put your order id in `metadata` when you create the session and read `data.object.metadata.order_id`.',
          ],
        },
        { t: 'sub', id: 'clock', title: 'Clocks and timestamps' },
        {
          t: 'p',
          text: `The ${L.toleranceSeconds}-second tolerance is measured against **your** server clock. Keep your servers on NTP. If you reject valid requests as stale, check the clock before you widen the window.`,
        },
        {
          t: 'mistakes',
          items: [
            'Doing slow work before answering: the request times out and is retried while you are still processing.',
            'Marking an order paid from the event alone, without checking the amount.',
            'Assuming events arrive in order.',
            'Answering `500` for an event you simply do not handle.',
          ],
        },
      ],
    },
    // ── 9 ────────────────────────────────────────────────────────────────────────────────────────────────────
    {
      id: 'webhooks-testing',
      title: 'Test your endpoint',
      lead: 'Send test events, replay real ones and develop against your own machine.',
      blocks: [
        { t: 'sub', id: 'test-event', title: 'Send test event' },
        {
          t: 'p',
          text: 'On any endpoint press **Send test event** and choose what to send. Cash.ew signs it like a real event, sends it right now, makes **one** attempt (no retries) and opens the delivery so you see your server’s answer. It works even while the endpoint is disabled, so you can check a fix before re-enabling it. Test events never count towards automatic disabling.',
        },
        {
          t: 'table',
          caption: 'What you can send',
          head: ['Choice', 'What it is', 'Where'],
          rows: [
            [
              'Connection test',
              'A short `webhook.test` message: can we reach your server, and does your signature check accept our request?',
              'Test and live endpoints',
            ],
            [
              '`payment.succeeded`, `payment.failed`, `payment.refunded`, `payout.paid`, `payout.failed`',
              'A **sample** of that real event, with the same fields as the real one, so you can check that your code reads it and answers it.',
              'Test endpoints only',
            ],
          ],
        },
        {
          t: 'callout',
          tone: 'warn',
          title: 'Samples are marked, and live endpoints never get them',
          text: 'A sample carries `"simulated": true`, its ids contain `sample`, and nothing was charged or paid out. Ignore samples in your books, and never ship an order on one. Live endpoints only accept the connection test, so a live system is never handed a “payment” that looks real.',
        },
        { t: 'sub', id: 'real-events', title: 'Trigger real test-mode events' },
        {
          t: 'ul',
          items: [
            'Create a payment session with a **test key**, open `checkoutUrl` and pay with a [test card](#test-mode) (or the simulated checkout): you receive `payment.succeeded` or `payment.failed` on your test endpoint.',
            'Refund it (`POST /v1/payment-sessions/:id/refunds`) to receive `payment.refunded`.',
            'Make a test withdrawal in **Balances** to receive `payout.paid` after it settles (a simulated hash, no funds move).',
          ],
        },
        { t: 'sub', id: 'replay', title: 'Replay an event' },
        {
          t: 'p',
          text: 'Open the **Delivery log**, press the **eye** to see the exact JSON, and **Resend** to deliver the same event again. Use it to test your idempotency (the second delivery must change nothing) and to catch up after an outage.',
        },
        { t: 'sub', id: 'delivery-log', title: 'Read the delivery log' },
        {
          t: 'p',
          text: `**Developers > Webhooks > Delivery log** lists every delivery of an endpoint (kept ${L.retentionDays} days). Filter by **status** (delivered, failed, retrying or waiting) and by **event type**. The **eye** on a row opens the delivery:`,
        },
        {
          t: 'ul',
          items: [
            '**Request**: the method and URL, the headers we sent (the signature only as a shape, never its value) and the exact JSON body.',
            '**Attempts**, oldest first: when, how long it took, the HTTP status or the reason there was none (timeout, DNS, TLS, refused connection…), and **the answer from your server**.',
            `The answer is shown as **plain text**: its content type, the \`Location\` of a redirect, and the first ${L.responseBodyMaxChars.toLocaleString('en-US')} characters of a text body (marked *truncated* when there was more). A non-text answer shows only its type.`,
          ],
        },
        { t: 'sub', id: 'local', title: 'Develop locally' },
        {
          t: 'ul',
          items: [
            'Expose your local server with a tunnel (see [Set up an endpoint](#webhooks-setup)) and register the tunnel URL as a **test** endpoint.',
            'Print the raw body and the `Cash.ew-Signature` header while you build; compare with the [test vectors](#webhooks-verify/vectors).',
            'The **Example project** tab has a runnable server with a complete webhook receiver (`POST /webhooks/cashew`).',
          ],
        },
        { t: 'sub', id: 'curl', title: 'Simulate a delivery yourself' },
        {
          t: 'code',
          caption: 'Send a correctly signed request to your own server',
          language: 'bash',
          code: `SECRET='cwhs_your_test_secret'
URL='http://localhost:3000/webhooks/cashew'
BODY='{"id":"evt_localTest00000000000001","object":"event","type":"webhook.test","apiVersion":"${WEBHOOK_API_VERSION}","mode":"test","createdAt":"2026-01-01T00:00:00.000Z","data":{"object":{"object":"webhook_test","message":"hello"}}}'
T=$(date +%s)
SIG=$(printf '%s.%s' "$T" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $NF}')

curl -i "$URL" -X POST -H 'Content-Type: application/json' \\
  -H "${H.eventId}: evt_localTest00000000000001" -H "${H.eventType}: webhook.test" \\
  -H "${H.signature}: t=$T,v1=$SIG" --data-binary "$BODY"`,
        },
        {
          t: 'p',
          text: 'Use `--data-binary` (not `-d`/`--data`, which can alter the body) so the bytes you sign are the bytes you send.',
        },
      ],
    },
    // ── 10 ───────────────────────────────────────────────────────────────────────────────────────────────────
    {
      id: 'webhooks-troubleshooting',
      title: 'Troubleshooting',
      lead: 'The most common reasons a signature does not verify, and why deliveries fail.',
      blocks: [
        { t: 'sub', id: 'signature', title: 'Signature does not match' },
        {
          t: 'table',
          caption: 'Signature problems',
          head: ['Symptom', 'Likely cause', 'Fix'],
          rows: [
            [
              'Always mismatches',
              'The body was parsed and re-serialised before verifying.',
              'Verify against the **raw bytes**. See [Use the raw body](#webhooks-verify/raw-body).',
            ],
            [
              'Mismatches only for some events',
              'Non-ASCII characters (accents, symbols) altered by a charset conversion.',
              'Keep the body as bytes; use UTF-8 for the signed payload.',
            ],
            [
              'Always mismatches, body untouched',
              'Wrong secret: the test and the live endpoint have different secrets, or an old one.',
              'Copy the secret of **this** endpoint. Use the whole string including `cwhs_`.',
            ],
            [
              'Mismatches after rolling a secret',
              'Only one `v1` was compared, or the new secret is not deployed yet.',
              'Compare against every `v1` and deploy the new secret within 24 hours.',
            ],
            [
              'Valid requests rejected as stale',
              'Your server clock is off by more than five minutes.',
              'Fix NTP. Do not remove the timestamp check.',
            ],
            [
              'Works locally, fails behind a proxy',
              'A reverse proxy or middleware decompresses, re-encodes or trims the body.',
              'Pass the body through untouched on this route.',
            ],
            [
              'Compare is always false',
              'Comparing hex text to raw bytes, or upper vs lower case.',
              'Decode both to bytes (or compare lower-case hex) and use a constant-time compare.',
            ],
          ],
        },
        { t: 'sub', id: 'delivery', title: 'Deliveries fail' },
        {
          t: 'table',
          caption: 'Delivery problems (see the Delivery log)',
          head: ['You see', 'Meaning', 'Fix'],
          rows: [
            [
              '`HTTP 401` / `403`',
              'Your server or a firewall refused the request.',
              'Do not require a login on this route: authentication is the signature. Allow the request through your WAF.',
            ],
            [
              '`HTTP 3xx` (redirect not followed)',
              'Your URL redirects. We never follow redirects.',
              'Register the final URL (check `http` vs `https`, trailing slash, `www`).',
            ],
            ['`HTTP 404`', 'The path does not exist on your server.', 'Check the route and the URL you registered.'],
            ['`HTTP 5xx`', 'Your handler crashed or was overloaded.', 'Fix and wait for the retry, or **Resend**.'],
            ['Timed out', `No answer within ${L.requestTimeoutSeconds} seconds.`, 'Answer first, work afterwards.'],
            ['Could not connect', 'Nothing listens there, or a firewall blocks it.', 'Check the host, port (443 or 8443) and firewall.'],
            [
              'TLS / certificate error',
              'Expired, self-signed or wrong-name certificate; missing intermediate.',
              'Install a valid public certificate with the full chain.',
            ],
            [
              'Address not allowed',
              'The URL points at a private or local address.',
              'Use a public address (a tunnel for local development).',
            ],
            ['Endpoint disabled', `After ${L.autoDisableAfter} failed deliveries in a row.`, 'Fix it, send a test event, re-enable.'],
          ],
        },
        {
          t: 'ul',
          items: [
            'The delivery log shows the HTTP status, how long your server took and which attempt it was. The **eye** shows exactly what was sent and what your server answered, attempt by attempt.',
            `We keep the first ${L.responseBodyMaxChars.toLocaleString('en-US')} characters of a text answer (and its content type) for ${L.retentionDays} days, to help you debug. They are shown to you as plain text only.`,
          ],
        },
      ],
    },
    // ── 11 ───────────────────────────────────────────────────────────────────────────────────────────────────
    {
      id: 'webhooks-security',
      title: 'Security best practices',
      lead: 'Keep your secret safe, verify everything, and limit what a forged request can do.',
      blocks: [
        { t: 'sub', id: 'secret', title: 'Protect the signing secret' },
        {
          t: 'ul',
          items: [
            'Keep it in your secret manager or an environment variable. Never in source control, client-side code, logs or chat.',
            'One secret per endpoint: a leak affects one endpoint, and you can roll it from the dashboard without touching the others.',
            'Roll it when someone who knew it leaves, and if you suspect a leak: the old one keeps working for 24 hours while you deploy the new one.',
            'We store only an encrypted copy and show the secret once; support cannot read it back to you.',
          ],
        },
        { t: 'sub', id: 'verification', title: 'Verify, and verify properly' },
        {
          t: 'ul',
          items: [
            'Verify every request on the **raw body**, compare in **constant time** and enforce the five-minute tolerance.',
            'Reject with `400` and do **nothing** when verification fails: no processing, no “maybe it is fine”.',
            'Deduplicate on the event id; a captured request replayed within five minutes is the same event.',
            'Do not rely on source IPs: Cash.ew’s egress addresses can change, and IPs are not proof of identity.',
          ],
        },
        { t: 'sub', id: 'transport', title: 'Transport and hosting' },
        {
          t: 'ul',
          items: [
            'HTTPS only, with a valid certificate. We refuse plain `http://` for real endpoints.',
            'Keep the webhook route small: limit the body size (events are about 1 KB; 128 KB is generous), no heavy work, no redirects.',
            'Treat every field as untrusted input (descriptions and metadata come from your own sessions, but still escape them before showing them anywhere).',
            'Answer errors with a bare status: do not echo stack traces or the secret.',
          ],
        },
        { t: 'sub', id: 'money', title: 'Money decisions' },
        {
          t: 'ul',
          items: [
            'Confirm money-related facts with the API (`GET /v1/payment-sessions/:id`) before shipping goods; compare amount and currency with your order.',
            'Log event ids and outcomes, never the secret or full payloads containing customer data you do not need.',
          ],
        },
      ],
    },
  ];
}
