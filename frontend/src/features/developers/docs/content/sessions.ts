import { MAX_CHARGE, MIN_CHARGE } from '@cashew/shared';
import type { DocSection, Param } from './model';
import { LIST_LOOP, REQ, RES, curlWithHeaders, sampleOf } from './examples';

const n = (x: number) => x.toLocaleString('en-US');

export const CREATE_PARAMS: Param[] = [
  {
    name: 'amount',
    type: 'integer',
    required: true,
    description: `Amount in minor units (cents): 2500 = 25.00. Whole numbers only, from ${MIN_CHARGE} (0.50) to ${n(MAX_CHARGE)}.`,
  },
  {
    name: 'currency',
    type: 'string',
    required: true,
    description:
      '"usd", "eur" or "brl". Case-insensitive ("USD" and " Eur " work); responses always use upper case. Other currencies are rejected. "brl" can only be paid with Pix: see [Pix (Brazil)](#pix).',
  },
  {
    name: 'description',
    type: 'string',
    required: false,
    description:
      'Up to 200 characters. Shown to the customer on the checkout page. Name the product or service you really sell: the Terms of Service require it.',
  },
  {
    name: 'customerEmail',
    type: 'string',
    required: false,
    description: 'A valid email address, up to 254 characters. Stored lower-cased.',
  },
  {
    name: 'metadata',
    type: 'object',
    required: false,
    description:
      'Your own data, echoed back on the session. At most 10 keys; keys are 1-40 characters of letters, numbers, "_", "." or "-"; values are strings up to 200 characters. Never put secrets in it.',
  },
  {
    name: 'returnUrl',
    type: 'string',
    required: false,
    description:
      'Where the "Return to merchant" button on the checkout leads after the payment. Must be https:// (http://localhost is accepted for development), up to 2048 characters.',
  },
  {
    name: 'paymentMethod',
    type: 'string',
    required: false,
    description:
      '"card" (the default for USD and EUR), "mbway" or "pix". With "mbway" (EUR only) the customer is asked in their MB WAY app right away: see [MB WAY (Portugal)](#mbway). With "pix" (BRL only) the response carries the Pix code: see [Pix (Brazil)](#pix). Both need `customer`.',
  },
  {
    name: 'paymentMethods',
    type: 'array',
    required: false,
    description:
      'The ways the hosted checkout offers: `["card","mbway"]` shows a choice (EUR only); `["pix"]` is for BRL. Send either `paymentMethod` or `paymentMethods`.',
  },
  {
    name: 'customer',
    type: 'object',
    required: 'with paymentMethod "mbway" or "pix"',
    description:
      'The payer of an MB WAY payment (`name`, `phone`, a Portuguese mobile number, and `taxId`, their NIF) or of a Pix payment (`name` and `taxId`, their CPF or CNPJ; optionally `email` and `phone`). Not used for cards.',
  },
];

export const SESSION_FIELDS: Param[] = [
  {
    name: 'id',
    type: 'string',
    description:
      'Unique id of the session (and of the payment it creates): `cashew_id_` + 15 letters and numbers. Sales from before this format keep their `pay_…` id.',
  },
  { name: 'object', type: '"payment_session"', description: 'Always "payment_session".' },
  {
    name: 'mode',
    type: '"test" | "live"',
    description: 'Taken from the key you used: sk_test_ creates test sessions, sk_live_ live ones.',
  },
  { name: 'amount', type: 'integer', description: 'Minor units.' },
  { name: 'currency', type: '"USD" | "EUR" | "BRL"', description: 'Upper case.' },
  {
    name: 'status',
    type: 'string',
    description:
      '"open" while the customer has not paid, then "succeeded" or "failed"; "refunded" after a full refund; "expired" if it was never paid.',
  },
  { name: 'description', type: 'string | null', description: 'As sent, or null.' },
  { name: 'customerEmail', type: 'string | null', description: 'As sent (lower-cased), or null.' },
  { name: 'metadata', type: 'object', description: 'As sent; an empty object when none.' },
  { name: 'checkoutUrl', type: 'string', description: 'The hosted checkout page. Send the customer here.' },
  {
    name: 'expiresAt',
    type: 'ISO 8601',
    description:
      'Sessions expire 24 hours after creation. After that an unpaid session becomes "expired" and its checkout shows "expired".',
  },
  { name: 'createdAt', type: 'ISO 8601', description: 'Creation time.' },
  {
    name: 'paymentMethods / paymentMethod / mbway',
    type: 'array / string / object',
    description:
      'Only on links that offer MB WAY: the ways it can be paid, how it was paid, and the MB WAY attempt (`awaiting_approval`, `succeeded`, `failed`, `expired`, with the VAT and the total). See [MB WAY (Portugal)](#mbway).',
  },
  {
    name: 'pix',
    type: 'object | null',
    description:
      'Only on Pix (BRL) links: the Pix charge (`pending`, `paid`, `refund_requested`, `refunded`, `med` or `expired`, with the code to pay while it is pending). `paymentMethods` and `paymentMethod` are present too. See [Pix (Brazil)](#pix).',
  },
];

export const STATUS_ROWS: Array<[string, string]> = [
  ['open', 'A link waiting for the customer to pay. It is not a payment yet: nothing has been charged.'],
  [
    'succeeded',
    'The payment was received: the card was charged, MB WAY was approved or Pix was paid. Funds enter your balance, net of your fee: the percentage of the amount first, then the fixed amount, at the rate shown in Settings > Pricing. Partial refunds keep this status.',
  ],
  ['failed', 'The card was declined or authentication failed. A failed session cannot be paid again: create a new one.'],
  ['refunded', 'Refunded in full.'],
  ['expired', 'Nobody paid before `expiresAt`. No payment was created and nothing was charged.'],
];

export const sessionSections = (): DocSection[] => [
  {
    id: 'create-payment',
    title: 'Create a payment',
    lead: 'A payment session is a checkout link waiting for your customer. Creating one returns the hosted checkout link; no payment exists until the customer’s card is charged or declined.',
    blocks: [
      {
        t: 'endpoint',
        method: 'POST',
        path: '/v1/payment-sessions',
        summary: 'Create a payment session and get its checkout link.',
        limit: '30 requests/min per key',
        headers: ['Authorization', 'Content-Type'],
        optionalHeaders: ['Idempotency-Key'],
      },
      {
        t: 'p',
        text: 'Send the key as `Authorization: Bearer YOUR_SECRET_KEY` and the body as JSON (`Content-Type: application/json`). Unknown properties are rejected.',
      },
      { t: 'sub', id: 'parameters', title: 'Parameters' },
      { t: 'params', caption: 'Request body', rows: CREATE_PARAMS },
      { t: 'sub', id: 'request-builder', title: 'Request builder' },
      { t: 'builder', id: 'create' },
      { t: 'sub', id: 'examples', title: 'Examples' },
      { t: 'request', caption: 'USD payment, all options', sample: sampleOf(REQ.createUsd), allLangs: true },
      { t: 'request', caption: 'EUR payment', sample: sampleOf(REQ.createEur) },
      { t: 'request', caption: 'Smallest possible request', sample: sampleOf(REQ.createMinimal) },
      { t: 'sub', id: 'response', title: 'Response' },
      { t: 'response', caption: 'What you’ll see: response 201 (USD)', code: RES.session },
      { t: 'response', caption: 'What you’ll see: response 201 (EUR)', code: RES.sessionEur },
      { t: 'sub', id: 'session-object', title: 'The payment session object & statuses' },
      { t: 'params', caption: 'Payment session fields', rows: SESSION_FIELDS, collapsible: true, open: false },
      { t: 'h3', text: 'Statuses' },
      { t: 'defs', items: STATUS_ROWS.map(([k, v]) => [`\`${k}\``, v]) },
      {
        t: 'mistakes',
        items: [
          'Sending the amount in major units (`25.00`): it must be an integer in minor units, `2500`.',
          'An amount below `50` (0.50) or a currency other than `usd`, `eur` or `brl`: both answer `400 validation_error` with the field named in `fields`.',
          'Creating the session in the browser. Only your server may hold the key.',
          'Retrying a timed-out request without an `Idempotency-Key`: you can end up with two sessions.',
        ],
      },
    ],
  },
  {
    id: 'idempotency',
    title: 'Idempotency & retries',
    lead: 'Make creating a session safe to retry.',
    blocks: [
      {
        t: 'p',
        text: 'Send a unique `Idempotency-Key` (1-64 characters: letters, numbers, `_` or `-`; for example your order id) when creating a session. If your request times out, repeat it with the same key within 24 hours: you get the original session back, with an `Idempotent-Replayed: true` response header, instead of a duplicate.',
      },
      {
        t: 'p',
        text: 'Reusing a key with a **different** body, or while the first request is still running, answers `409 idempotency_conflict`. Only `POST /v1/payment-sessions` supports the header.',
      },
      { t: 'request', caption: '1. First request (creates the session)', sample: sampleOf(REQ.idemFirst) },
      { t: 'request', caption: '2. Same key and body again (curl -i shows the replay header)', sample: curlWithHeaders(REQ.idemFirst) },
      { t: 'response', caption: 'What you’ll see for the repeat', code: RES.replay },
      { t: 'request', caption: '3. Same key, different body', sample: sampleOf(REQ.idemDifferent) },
      { t: 'response', caption: 'What you’ll see (409)', code: RES.conflict },
      {
        t: 'mistakes',
        items: [
          'Generating a new random key on every retry: that defeats the protection. Derive it from your order id.',
          'Changing the amount between retries with the same key: that is a 409, create a new key for a new payment.',
        ],
      },
    ],
  },
  {
    id: 'hosted-checkout',
    title: 'Hosted checkout',
    lead: 'Send the customer to the session’s `checkoutUrl`: Cash.ew shows the payment page, collects the card and tells you the result through the API.',
    blocks: [
      { t: 'sub', id: 'what-you-do', title: 'What you do' },
      {
        t: 'ul',
        ordered: true,
        items: [
          'Create a payment session on your server and keep its `id` with your order.',
          'Redirect the customer (HTTP 303, or a link or button) to `checkoutUrl`.',
          'When the customer comes back (for example through your `returnUrl`) or after a short wait, read the result from the API.',
        ],
      },
      { t: 'sub', id: 'checkout-page', title: 'What the checkout page does' },
      {
        t: 'ul',
        items: [
          'Shows your business name, the amount, the currency and your `description`.',
          'Collects the card in Cash.ew’s secure, encrypted card fields and handles card errors and 3-D Secure authentication for you.',
          'Offers the ways the link allows: the card form, MB WAY for a link in EUR that offers it ([MB WAY](#mbway)), or Pix for a link in BRL, with the QR code and the code to copy ([Pix](#pix)).',
          'Works the same in test and live mode. In test mode it also lists the [Cash.ew test cards](#test-mode).',
          'Refuses to take a payment for a session that has expired (24 hours) or was already paid.',
        ],
      },
      { t: 'sub', id: 'after-payment', title: 'What happens after payment' },
      {
        t: 'ul',
        items: [
          'The customer sees a confirmation (or a clear failure reason, such as a declined card) on the Cash.ew page.',
          'If you sent a `returnUrl`, a **Return to merchant** button leads back to your site. Cash.ew does not add the result to that URL: never treat the visit itself as proof of payment.',
          'Cash.ew confirms the result with the card network and updates the session’s `status` to `succeeded` or `failed`.',
        ],
      },
      { t: 'sub', id: 'read-the-result', title: 'How to read the result' },
      {
        t: 'ul',
        items: [
          'Call `GET /v1/payment-sessions/:id` from your server and fulfil the order only when `status` is `succeeded`.',
          'If it is still `open`, poll every few seconds for a bounded time (see [Getting the result](#webhooks)).',
          'No card data ever touches your server or your website: the customer types the card only on the Cash.ew page.',
        ],
      },
      {
        t: 'code',
        caption: 'Redirect to the checkout (Node.js, Express)',
        language: 'js',
        code: `app.post('/checkout', async (req, res) => {
  const response = await fetch('https://YOUR_CASHEW_BASE_URL/v1/payment-sessions', {
    method: 'POST',
    headers: {
      Authorization: \`Bearer \${process.env.CASHEW_SECRET_KEY}\`, // server-side only
      'Content-Type': 'application/json',
      'Idempotency-Key': \`order-\${req.body.orderId}\`,
    },
    body: JSON.stringify({ amount: 2500, currency: 'usd', returnUrl: 'https://shop.example.com/complete' }),
  });
  const session = await response.json();
  // Save session.id with the order, then send the customer to Cash.ew.
  res.redirect(303, session.checkoutUrl);
});

// On https://shop.example.com/complete, ask YOUR server for GET /v1/payment-sessions/:id
// and trust that status, never the URL the customer arrived with.`,
      },
      {
        t: 'callout',
        tone: 'warn',
        title: 'Do not trust the browser for the outcome',
        text: 'Landing on your `returnUrl` only means the customer left the checkout. Confirm the real result on your server with `GET /v1/payment-sessions/:id` before fulfilling an order.',
      },
    ],
  },
  {
    id: 'retrieve-payment',
    title: 'Retrieve a payment',
    lead: 'Read a session’s current status, or page through all of them.',
    blocks: [
      { t: 'sub', id: 'get-one', title: 'Get one payment' },
      {
        t: 'endpoint',
        method: 'GET',
        path: '/v1/payment-sessions/:id',
        summary: 'Returns the payment session object. The session must belong to the mode of your key.',
        limit: '100 requests/min per key',
        headers: ['Authorization'],
      },
      { t: 'builder', id: 'retrieve' },
      { t: 'request', caption: 'Retrieve a payment session', sample: sampleOf(REQ.retrieve), panelOnly: true },
      { t: 'response', caption: 'What you’ll see: a session that was paid', code: RES.succeeded },
      { t: 'sub', id: 'list', title: 'List, filter & paginate' },
      {
        t: 'endpoint',
        method: 'GET',
        path: '/v1/payment-sessions',
        summary: 'Newest first. Pages through every session of the mode of your key.',
        limit: '100 requests/min per key',
        headers: ['Authorization'],
      },
      {
        t: 'params',
        caption: 'Query parameters',
        rows: [
          { name: 'status', type: 'string', required: false, description: '`open`, `succeeded`, `failed`, `refunded` or `expired`.' },
          { name: 'currency', type: 'string', required: false, description: '`usd`, `eur` or `brl` (any case).' },
          { name: 'limit', type: 'integer', required: false, description: '1 to 100, default 25.' },
          {
            name: 'cursor',
            type: 'string',
            required: false,
            description: 'Pass the `nextCursor` of the previous page. `nextCursor: null` means there are no more pages.',
          },
        ],
      },
      { t: 'builder', id: 'list' },
      { t: 'request', caption: 'Filter: succeeded EUR sessions', sample: sampleOf(REQ.listFiltered) },
      { t: 'request', caption: 'Next page (pass the previous nextCursor)', sample: sampleOf(REQ.listNext) },
      { t: 'request', caption: 'Loop through every page', sample: LIST_LOOP },
      { t: 'response', caption: 'What you’ll see', code: RES.list },
      {
        t: 'mistakes',
        items: [
          'Expecting simulated payments created with “Add a simulated payment instantly” to appear: the list only contains sessions created through the API.',
          'Building the cursor yourself: treat `nextCursor` as an opaque string.',
        ],
      },
    ],
  },
  {
    id: 'refunds',
    title: 'Refunds',
    lead: 'Return money for a succeeded payment.',
    blocks: [
      {
        t: 'callout',
        tone: 'warn',
        title: 'MB WAY payments cannot be refunded here',
        text: 'A refund request for an MB WAY payment answers `409 payment_not_refundable`. If a customer must get their money back, contact support. See [MB WAY (Portugal)](#mbway).',
      },
      {
        t: 'callout',
        tone: 'info',
        title: 'Pix payments are refunded in full, and the bank confirms later',
        text: 'A Pix payment can only be refunded for its whole amount (send `{}`). The answer is `pending`; the payment becomes `refunded` when the bank confirms. See [Refund a Pix payment](#pix/refunds).',
      },
      {
        t: 'endpoint',
        method: 'POST',
        path: '/v1/payment-sessions/:id/refunds',
        summary: 'Refund all or part of a succeeded payment (a Pix payment: all of it).',
        limit: '100 requests/min per key',
        headers: ['Authorization', 'Content-Type'],
      },
      {
        t: 'params',
        caption: 'Refund request body',
        rows: [
          {
            name: 'amount',
            type: 'integer',
            required: false,
            description:
              'Minor units to refund, at least 1 and at most what is still refundable. Omit it (send `{}`) to refund the full remaining amount.',
          },
        ],
      },
      { t: 'builder', id: 'refund' },
      { t: 'request', caption: 'Full refund', sample: sampleOf(REQ.refundFull) },
      { t: 'request', caption: 'Partial refund (10.00)', sample: sampleOf(REQ.refundPartial) },
      { t: 'response', caption: 'What you’ll see (201)', code: RES.refund },
      {
        t: 'p',
        text: 'Only `succeeded` payments can be refunded. Partial refunds are allowed for cards: you can refund several times until the full amount has been returned, then the payment’s status becomes `refunded`. A Pix payment is refunded in full only. Processing fees are not returned. The refund `status` is `succeeded` or `pending` (a Pix refund stays `pending` until the bank confirms it).',
      },
      { t: 'response', caption: 'What you’ll see: refunding something that is not refundable (409)', code: RES.notRefundable },
      {
        t: 'mistakes',
        items: [
          'Refunding a session that is still `open`, `failed` or `expired`: only `succeeded` ones can be refunded (409 `payment_not_refundable`).',
          'Refunding part of a Pix payment: Pix payments are refunded in full only.',
          'Refunding more than what is left: the second partial refund is limited to the remaining amount.',
          'Expecting the fee back: the fee charged on a payment is not returned on a refund, and a later change of your rate never changes a payment that was already made.',
        ],
      },
    ],
  },
  {
    id: 'balance',
    title: 'Balance',
    lead: 'Your available and pending funds per currency, for the mode of your key.',
    blocks: [
      {
        t: 'endpoint',
        method: 'GET',
        path: '/v1/balance',
        summary: 'Available and pending funds in USD, EUR and BRL.',
        limit: '100 requests/min per key',
        headers: ['Authorization'],
      },
      { t: 'builder', id: 'balance' },
      { t: 'request', caption: 'Retrieve your balance', sample: sampleOf(REQ.balance), panelOnly: true },
      { t: 'response', caption: 'What you’ll see (200)', code: RES.balance },
      {
        t: 'p',
        text: 'All amounts are minor units. `available` can be paid out; `pending` is still settling, and `settlementDays` is the settlement delay in days for live payments. Test balances are simulated and settle within minutes.',
      },
      { t: 'mistakes', items: ['Reading a test balance as real money: test and live balances are separate ledgers and never mix.'] },
    ],
  },
];
