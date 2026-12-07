import { MBWAY_FAILURE_TEXT, MBWAY_TEST_NUMBERS, MBWAY_VAT_RATE_BPS, formatMoney, mbwayVat } from '@cashew/shared';
import type { DocSection, Param } from './model';
import { REQ, RES, sampleOf } from './examples';

/** What the customer pays for a base amount: `€100.00` → `€23.00` → `€123.00`. Computed with the SAME function as the API, so the docs can never drift. */
const eur = (minor: number) => formatMoney(minor, 'EUR');
const vatRow = (base: number): string[] => {
  const { vat, total } = mbwayVat(base);
  return [eur(base), eur(vat), eur(total), eur(base)];
};

export const MBWAY_CREATE_PARAMS: Param[] = [
  {
    name: 'amount',
    type: 'integer',
    required: true,
    description:
      'The price in euro cents: 10000 = €100.00. This is the amount YOU receive (before fees). The 23% VAT is added on top, for the customer to pay.',
  },
  {
    name: 'currency',
    type: 'string',
    required: true,
    description: 'Always "eur". MB WAY exists only in euros: any other currency is refused with the error `mbway_currency_must_be_eur`.',
  },
  {
    name: 'paymentMethod',
    type: 'string',
    required: true,
    description: 'Send "mbway" to ask the customer in their MB WAY app right away. (Without it the link is a card payment, as before.)',
  },
  { name: 'customer', type: 'object', required: true, description: 'The person who pays. All three fields below are required.' },
  { name: 'customer.name', type: 'string', required: true, description: 'Their full name, 2 to 80 characters.' },
  {
    name: 'customer.phone',
    type: 'string',
    required: true,
    description:
      'The Portuguese mobile number of their MB WAY account: 9 digits starting with 91, 92, 93 or 96, with or without +351. Spaces and dashes are fine: "912 345 678" works.',
  },
  {
    name: 'customer.taxId',
    type: 'string',
    required: true,
    description:
      'Their NIF, the 9-digit Portuguese tax number (for example 123456789). Cash.ew checks the number is valid. It is sent to MB WAY and not kept.',
  },
  {
    name: 'description',
    type: 'string',
    required: false,
    description:
      'Up to 200 characters. Shown to the customer. Name the product or service you really sell: the Terms of Service require it.',
  },
  { name: 'customerEmail', type: 'string', required: false, description: 'Optional e-mail of the customer.' },
  {
    name: 'metadata',
    type: 'object',
    required: false,
    description: 'Your own data, echoed back on the payment. At most 10 keys. Never put secrets in it.',
  },
  {
    name: 'returnUrl',
    type: 'string',
    required: false,
    description: 'Where the "Return to merchant" button leads (only used by the hosted checkout page).',
  },
];

export const MBWAY_FIELDS: Param[] = [
  { name: 'id', type: 'string', description: 'The payment session id (`cashew_id_…`). Use it to read the result later.' },
  {
    name: 'status',
    type: 'string',
    description:
      'The session: "open" while the customer has not approved yet, then "succeeded" (paid) or "failed". See the statuses below.',
  },
  {
    name: 'amount / currency',
    type: 'integer / "EUR"',
    description: 'The price you set, in cents (what you receive, before fees), and the currency.',
  },
  { name: 'paymentMethods', type: 'array', description: '`["mbway"]` for this payment.' },
  { name: 'paymentMethod', type: '"mbway"', description: 'Appears once the payment has an outcome: how it was paid.' },
  {
    name: 'mbway.status',
    type: 'string',
    description: '"awaiting_approval" (the customer was asked), "succeeded", "failed" or "expired" (nobody answered in time).',
  },
  {
    name: 'mbway.phone',
    type: 'string',
    description: 'The customer’s phone, masked: `+351 91•••••78`. The full number is never returned.',
  },
  { name: 'mbway.amount', type: 'integer', description: 'The base amount in cents: the same as `amount`.' },
  { name: 'mbway.vat', type: 'object', description: '`rate` (0.23) and `amount`: the VAT in cents that is added on top.' },
  { name: 'mbway.totalAmount', type: 'integer', description: 'What the customer pays: `amount` + VAT, in cents.' },
  {
    name: 'mbway.expiresAt',
    type: 'ISO 8601',
    description: 'The customer can approve until this moment (a few minutes after the request).',
  },
  {
    name: 'mbway.failureCode',
    type: 'string | null',
    description: 'Why it did not succeed: `mbway_declined`, `mbway_rejected` or `mbway_expired`. Null otherwise.',
  },
];

const failureRows = (Object.keys(MBWAY_FAILURE_TEXT) as Array<keyof typeof MBWAY_FAILURE_TEXT>).map((k) => [
  `\`${k}\``,
  MBWAY_FAILURE_TEXT[k],
]);

export const mbwaySections = (): DocSection[] => [
  {
    id: 'mbway',
    title: 'MB WAY (Portugal)',
    lead: 'Let your customers in Portugal pay with MB WAY: they approve the payment in the MB WAY app on their phone. No card, no typing numbers.',
    blocks: [
      {
        t: 'endpoint',
        method: 'POST',
        path: '/v1/payment-sessions',
        summary: 'Create a payment session with paymentMethod "mbway": the customer is asked in their MB WAY app.',
        limit: '30 requests/min per key',
        headers: ['Authorization', 'Content-Type'],
        optionalHeaders: ['Idempotency-Key'],
      },
      {
        t: 'callout',
        tone: 'info',
        title: 'In short',
        text: 'Use the same call as for cards, add `"paymentMethod": "mbway"` and the customer’s name, phone and NIF, and price in **EUR**. The customer approves in the app. You get the result by webhook, or by reading the payment.',
      },

      { t: 'sub', id: 'what-is-mbway', title: 'What is MB WAY?' },
      {
        t: 'p',
        text: 'MB WAY is the most popular way to pay online in Portugal. The customer has an app on their phone linked to their bank account. Instead of typing a card number, they type their phone number, the app shows a request, and they approve it with their fingerprint or PIN.',
      },
      {
        t: 'p',
        text: 'With Cash.ew you do not need a separate contract or a separate integration: it is one more way to pay, in the same API.',
      },

      { t: 'sub', id: 'how-it-works', title: 'How it works' },
      {
        t: 'ul',
        ordered: true,
        items: [
          'Your customer chooses **MB WAY** in your shop and gives their name, phone number and NIF.',
          'Your server calls `POST /v1/payment-sessions` with `paymentMethod: "mbway"`.',
          'Cash.ew sends a request to the customer’s **MB WAY app**. The customer sees the amount to pay.',
          'The customer **approves** it in the app (usually within a minute). They have a few minutes to do it.',
          'Cash.ew confirms the payment, adds it to your balance and tells your server with a **webhook**. You can also read the payment at any time.',
        ],
      },
      { t: 'flow', kind: 'mbway' },
      {
        t: 'callout',
        tone: 'good',
        title: 'Nothing to confirm by yourself',
        text: 'Cash.ew checks every MB WAY payment with MB WAY before it counts. A payment is only marked paid when MB WAY confirms it, so you never have to trust the customer’s browser.',
      },

      { t: 'sub', id: 'what-you-need', title: 'What you need' },
      {
        t: 'defs',
        items: [
          ['Currency', 'Euro only. Send `"currency": "eur"`. MB WAY does not exist in other currencies.'],
          ['The customer’s phone', 'The **Portuguese mobile number** of their MB WAY account (91, 92, 93 or 96).'],
          ['The customer’s NIF', 'Their **9-digit Portuguese tax number**. MB WAY requires it.'],
          [
            'A secret key',
            'Your `sk_test_…` key to try it, your `sk_live_…` key to be paid. Keys work like for cards: see [Authentication](#authentication).',
          ],
          ['A webhook endpoint', 'Recommended: so your server learns the result by itself. See [Webhooks overview](#webhooks-overview).'],
        ],
      },
      {
        t: 'callout',
        tone: 'warn',
        title: 'Live mode',
        text: 'MB WAY in live mode must be switched on for your account. Until it is, live requests answer `503 payments_unavailable`. Test mode always works. Ask support to enable it when you are ready.',
      },

      { t: 'sub', id: 'how-much', title: 'How much the customer pays' },
      {
        t: 'p',
        text: `In Portugal, MB WAY payments carry **${MBWAY_VAT_RATE_BPS / 100}% VAT**. Cash.ew adds it **on top of your price**: the customer pays your price plus VAT, and **you receive your price**, before Cash.ew's fee.`,
      },
      {
        t: 'table',
        caption: 'Examples',
        head: ['You set (amount)', 'VAT 23%', 'The customer pays', 'You receive (before fees)'],
        rows: [vatRow(1000), vatRow(2500), vatRow(4999), vatRow(10_000)],
      },
      {
        t: 'ul',
        items: [
          'The VAT is rounded to the cent. On €49.99 the VAT is 11.4977 → **€11.50**, so the customer pays **€61.49**. **Half a cent rounds up**: on €0.50 the VAT is 11.5 cents, which becomes 12 cents.',
          'Your fee is calculated on **your price only**, never on the VAT. The VAT is not your money.',
          'The response shows every number: `mbway.vat.amount` and `mbway.totalAmount`. The hosted checkout page shows them to the customer too.',
        ],
      },

      { t: 'sub', id: 'create', title: 'Create an MB WAY payment' },
      { t: 'params', caption: 'Request body', rows: MBWAY_CREATE_PARAMS },
      { t: 'builder', id: 'create-mbway' },
      { t: 'request', caption: 'MB WAY payment, EUR 100.00', sample: sampleOf(REQ.mbwayCreate), allLangs: true, panelOnly: true },
      {
        t: 'callout',
        tone: 'info',
        title: 'Retrying safely',
        text: 'Send an `Idempotency-Key` header (like in the example). If your request times out and you send it again with the same key, Cash.ew returns the same payment and does **not** ask the customer twice. See [Idempotency & retries](#idempotency).',
      },

      { t: 'sub', id: 'response', title: 'The response' },
      { t: 'response', caption: 'What you’ll see: response 201', code: RES.mbwayCreated },
      { t: 'params', caption: 'The fields that are new for MB WAY', rows: MBWAY_FIELDS },
      {
        t: 'p',
        text: 'The other fields (`id`, `mode`, `amount`, `currency`, `checkoutUrl`, `expiresAt`…) are the same as for any payment session: see [Create a payment](#create-payment).',
      },

      { t: 'sub', id: 'hosted', title: 'Or let the customer pay on the hosted page' },
      {
        t: 'p',
        text: 'Do not want to collect the phone number and NIF yourself? Create the payment link with `paymentMethods` and send the customer to `checkoutUrl`. The page lets them choose **Card** or **MB WAY** and asks for the details itself.',
      },
      { t: 'request', caption: 'A link that offers card and MB WAY', sample: sampleOf(REQ.mbwayHosted) },
      { t: 'response', caption: 'What you’ll see: response 201', code: RES.mbwayHosted },
      {
        t: 'ul',
        items: [
          '`paymentMethods` is a list: `["mbway"]` for MB WAY only, `["card","mbway"]` to offer both. It needs `"currency": "eur"`.',
          'Send either `paymentMethod` or `paymentMethods`, not both.',
          'On the page the customer sees the amount, the VAT and the total, then approves in their app. The page updates by itself.',
        ],
      },

      { t: 'sub', id: 'statuses', title: 'Statuses and what to do' },
      {
        t: 'table',
        caption: 'What each state means',
        head: ['`status` (payment)', '`mbway.status`', 'What it means', 'What to do'],
        rows: [
          [
            '`open`',
            '`awaiting_approval`',
            'The customer has been asked and has not answered yet.',
            'Wait. Show “Approve in your MB WAY app”. Do **not** deliver yet.',
          ],
          [
            '`succeeded`',
            '`succeeded`',
            'The customer approved and MB WAY confirmed. The money is in your balance.',
            'Deliver the product or service.',
          ],
          [
            '`failed`',
            '`failed`',
            'The customer declined, or MB WAY or the bank did not authorise it. See `mbway.failureCode`.',
            'Tell the customer. They can try again: create a new payment or use the same link.',
          ],
          ['`failed`', '`expired`', 'Nobody approved in time.', 'Offer to send a new request.'],
        ],
      },
      { t: 'table', caption: 'Failure codes (`mbway.failureCode`)', head: ['Code', 'Meaning'], rows: failureRows },
      { t: 'response', caption: 'A payment that was approved', code: RES.mbwayPaid },
      { t: 'response', caption: 'A payment the customer declined', code: RES.mbwayFailed },
      {
        t: 'callout',
        tone: 'info',
        title: 'There is no “pending payment”',
        text: 'While the customer has not answered, the payment session is `open`: a payment (with a status of `succeeded` or `failed`) only exists once there is an outcome. That is the same rule as for cards.',
      },

      { t: 'sub', id: 'webhooks', title: 'Webhooks for MB WAY' },
      {
        t: 'p',
        text: 'MB WAY payments use the **same webhooks as every other payment**: `payment.succeeded` and `payment.failed`, signed the same way. Nothing new to set up. The object inside has two extra fields for MB WAY: `paymentMethod` (`"mbway"`) and the `mbway` object.',
      },
      { t: 'response', caption: 'payment.succeeded for an MB WAY payment', code: RES.mbwayWebhook },
      {
        t: 'ul',
        items: [
          'Verify the signature and answer `200` quickly: see [Verify signatures](#webhooks-verify).',
          'Use `data.object.id` to find your order and `data.object.status` to decide what to do.',
          'If you miss a webhook, `GET /v1/payment-sessions/:id` always tells the truth.',
        ],
      },

      { t: 'sub', id: 'test', title: 'Test MB WAY' },
      {
        t: 'p',
        text: 'With your **`sk_test_…`** key, MB WAY runs in a **simulator**: no real phone is asked and no money moves. The phone number you send decides what happens, so you can test every case.',
      },
      {
        t: 'table',
        caption: 'Test phone numbers',
        head: ['Phone number', 'What happens', 'When'],
        rows: MBWAY_TEST_NUMBERS.map((n) => [`\`${n.phone}\``, n.outcome, n.timing]),
      },
      {
        t: 'ul',
        items: [
          '**Any other valid Portuguese mobile number** (for example 936543210) is approved after about 5 seconds.',
          'Use any NIF with a valid check digit, for example `123456789`.',
          'The simulator sends the **same webhooks** as the real thing, so your whole integration is tested.',
          'A phone number can be used **3 times per hour**: use different numbers when you test many payments.',
          'Every number above is valid for the form in the checkout page too: the hosted page in test mode lists them.',
        ],
      },
      {
        t: 'callout',
        tone: 'good',
        title: 'Try it now',
        text: 'Run the request above with `phone` `910000001`, then read the payment two or three times: it moves from `awaiting_approval` to `succeeded`.',
      },

      { t: 'sub', id: 'go-live', title: 'Go live' },
      {
        t: 'checklist',
        steps: [
          { title: 'Verify your account', text: 'Live payments need your identity verification approved. See [Going live](#going-live).' },
          { title: 'Ask for MB WAY to be enabled', text: 'Contact support so that MB WAY is switched on for your live account.' },
          { title: 'Use your live key', text: 'Replace `sk_test_…` with `sk_live_…` on your server. Everything else stays the same.' },
          {
            title: 'Add a live webhook endpoint',
            text: 'Webhooks are separate for test and live. Create a live endpoint for `payment.succeeded` and `payment.failed`.',
            link: { to: '/developers?tab=webhooks', label: 'Open webhooks' },
          },
          {
            title: 'Try one small real payment',
            text: 'Pay €1.00 yourself with your own MB WAY and check that the order is delivered once.',
          },
          {
            title: 'Handle every outcome',
            text: 'Show the customer a clear message for declined, rejected and expired, and let them try again.',
          },
        ],
      },

      { t: 'sub', id: 'errors', title: 'MB WAY errors' },
      {
        t: 'table',
        caption: 'MB WAY errors and how to fix them',
        head: ['`error.code`', 'HTTP', 'Why', 'How to fix it'],
        rows: [
          ['`mbway_currency_must_be_eur`', '400', 'You asked for MB WAY with a currency other than EUR.', 'Use `"currency": "eur"`.'],
          [
            '`mbway_phone_invalid`',
            '400',
            'The phone is not a Portuguese mobile number.',
            'Send 9 digits starting with 91, 92, 93 or 96 (with or without +351).',
          ],
          [
            '`mbway_tax_id_invalid`',
            '400',
            'The NIF is not valid (wrong length or wrong check digit).',
            'Ask the customer to check their 9-digit NIF.',
          ],
          [
            '`validation_error`',
            '400',
            'Something else is wrong: a missing `customer`, both `paymentMethod` and `paymentMethods`, an unknown field.',
            'Read `error.fields` and fix the named fields.',
          ],
          [
            '`payments_unavailable`',
            '503',
            'MB WAY is not switched on for live mode on your account.',
            'Contact support. Test mode is not affected.',
          ],
          [
            '`processor_unavailable`',
            '503',
            'MB WAY could not be reached. Nothing was created.',
            'Wait a moment and send the request again (with the same `Idempotency-Key`).',
          ],
          [
            '`rate_limited`',
            '429',
            'Too many requests, or the same phone number was asked too many times (3 per hour).',
            'Wait. The `Retry-After` header says how long.',
          ],
          [
            '`conflict`',
            '409',
            'An MB WAY request is already waiting for the customer on this link.',
            'Wait for the customer to answer, then read the payment.',
          ],
          [
            '`payment_not_refundable`',
            '409',
            'You tried to refund an MB WAY payment.',
            'MB WAY payments cannot be refunded through the API: see “Limits and notes”.',
          ],
        ],
      },
      { t: 'response', caption: 'Example: wrong currency', code: RES.mbwayEur },
      { t: 'response', caption: 'Example: invalid phone number', code: RES.mbwayPhone },

      { t: 'sub', id: 'limits', title: 'Limits and notes' },
      {
        t: 'ul',
        items: [
          '**Euro only.** MB WAY exists only in EUR.',
          '**No refunds through the API.** MB WAY payments cannot be refunded with `POST /v1/payment-sessions/:id/refunds`: it answers `409 payment_not_refundable`. If a customer must get their money back, contact support.',
          '**The customer has a few minutes.** The request stays valid until `mbway.expiresAt`. After that the payment fails with `mbway_expired` and you can ask again.',
          '**Amount limits** are set by MB WAY and the customer’s bank. A payment above the customer’s limit is declined.',
          '**Your fee** is calculated on your price, not on the VAT. See your rates in Settings > Pricing.',
          '**Privacy.** The customer’s NIF and name are sent to MB WAY and are not kept. Cash.ew keeps only the masked phone number.',
          '**One request at a time.** While a customer is being asked, you cannot ask the same link again until they answer or it expires.',
        ],
      },
      { t: 'response', caption: 'What a refund attempt answers', code: RES.mbwayNotRefundable },

      { t: 'sub', id: 'faq', title: 'Questions people ask' },
      {
        t: 'defs',
        items: [
          ['Does the customer need an account with Cash.ew?', 'No. They only need the MB WAY app and a Portuguese mobile number.'],
          [
            'Where do I find the customer’s NIF?',
            'You ask for it in your checkout form. It is a 9-digit number printed on their citizen card and tax documents. Cash.ew checks that it is valid.',
          ],
          ['How long does the customer have?', 'A few minutes. `mbway.expiresAt` tells you the exact moment.'],
          [
            'The customer says they got no request. What now?',
            'Check the phone number (it must be the one of their MB WAY account) and that they have the app installed. Wait for the payment to fail or expire, then send a new request.',
          ],
          ['Can I charge in dollars?', 'No. MB WAY is only in euros.'],
          [
            'Why is the amount in the app higher than my price?',
            'The app shows what the customer pays: your price plus 23% VAT. You still receive your price.',
          ],
          ['Can I refund an MB WAY payment?', 'Not through the API. Contact support if a customer must be refunded.'],
          ['Do I need a different webhook?', 'No. MB WAY uses `payment.succeeded` and `payment.failed`, like cards.'],
        ],
      },
    ],
  },
];
