import {
  PIX_FAILURE_TEXT,
  PIX_LIMITS,
  PIX_SIMULATED_EXPIRY_SECONDS,
  PIX_SIMULATED_MED_SECONDS,
  PIX_SIMULATED_PAY_SECONDS,
  PIX_SIMULATED_REFUND_SECONDS,
  PIX_TEST_DOCUMENTS,
} from '@cashew/shared';
import type { DocSection, Param } from './model';
import { REQ, RES, sampleOf } from './examples';

/** `R$150.00` for 15000 centavos, written like the rest of the documentation (the API never formats money). */
const brl = (minor: number) => `R$${(minor / 100).toFixed(2)}`;

export const PIX_CREATE_PARAMS: Param[] = [
  {
    name: 'amount',
    type: 'integer',
    required: true,
    description:
      'The price in centavos: 15000 = R$150.00. This is exactly what the customer pays and what you receive (before fees). No tax is added on top.',
  },
  {
    name: 'currency',
    type: 'string',
    required: true,
    description:
      'Always "brl". Pix exists only in Brazilian reais (any other currency is refused with `pix_currency_must_be_brl`), and BRL can only be paid with Pix (another method is refused with `brl_requires_pix`).',
  },
  {
    name: 'paymentMethod',
    type: 'string',
    required: true,
    description:
      'Send "pix" to get the Pix code right away, in the response. (With `paymentMethods: ["pix"]` or no method at all the hosted page asks the payer instead: see “Or let the customer pay on the hosted page”.)',
  },
  { name: 'customer', type: 'object', required: true, description: 'The person who pays. `name` and `taxId` are required.' },
  { name: 'customer.name', type: 'string', required: true, description: 'Their full name, 2 to 80 characters.' },
  {
    name: 'customer.taxId',
    type: 'string',
    required: true,
    description:
      'Their CPF (11 digits) or, for a company, their CNPJ (14 characters). Dots, dashes and slashes are fine: "529.982.247-25" works. Cash.ew checks the check digits. It is passed on to process the payment and is not kept.',
  },
  {
    name: 'customerEmail',
    type: 'string',
    required: 'unless customer.email is sent',
    description:
      'The payer’s e-mail. Pix needs one: send it here, or as `customer.email`. It is passed on to process the payment and is not kept.',
  },
  {
    name: 'customer.phone',
    type: 'string',
    required: false,
    description: 'Optional. A Brazilian mobile number with area code, with or without +55: "(11) 91234-5678" works.',
  },
  {
    name: 'description',
    type: 'string',
    required: false,
    description:
      'Up to 200 characters. Shown to the customer. Name the product or service you really sell: the Terms of Service require it.',
  },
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

export const PIX_FIELDS: Param[] = [
  { name: 'id', type: 'string', description: 'The payment session id (`cashew_id_…`). Use it to read the result later.' },
  {
    name: 'status',
    type: 'string',
    description:
      'The session: "open" while the code can be paid, then "succeeded" (paid), "refunded" (refunded in full) or "expired". A Pix payment that the bank took back (MED) stays "succeeded": read `pix.status`.',
  },
  { name: 'amount / currency', type: 'integer / "BRL"', description: 'The price you set, in centavos, and the currency.' },
  { name: 'paymentMethods', type: 'array', description: '`["pix"]` for this payment.' },
  { name: 'paymentMethod', type: '"pix"', description: 'Appears once the payment exists: how it was paid.' },
  {
    name: 'pix.status',
    type: 'string',
    description: '"pending", "paid", "refund_requested", "refunded", "med" or "expired". See “The states of a Pix payment” below.',
  },
  { name: 'pix.amount', type: 'integer', description: 'The amount in centavos: the same as `amount`.' },
  { name: 'pix.expiresAt', type: 'ISO 8601', description: 'The code can be paid until this moment (24 hours after it was created).' },
  { name: 'pix.paidAt', type: 'ISO 8601 | null', description: 'When the payment was recognised. Null while pending or expired.' },
  { name: 'pix.refundedAt', type: 'ISO 8601 | null', description: 'When the refund was confirmed. Null otherwise.' },
  {
    name: 'pix.failureCode',
    type: 'string | null',
    description: 'Why a code was not paid: `pix_expired` or `pix_canceled`. Null otherwise.',
  },
  {
    name: 'pix.copyPaste',
    type: 'string | null',
    description:
      'The “copia e cola” code: the customer pastes it in their bank app, or you turn it into a QR code. Only while `pix.status` is "pending"; null afterwards.',
  },
];

const failureRows = (Object.keys(PIX_FAILURE_TEXT) as Array<keyof typeof PIX_FAILURE_TEXT>).map((k) => [`\`${k}\``, PIX_FAILURE_TEXT[k]]);

export const pixSections = (): DocSection[] => [
  {
    id: 'pix',
    title: 'Pix (Brazil)',
    lead: 'Let your customers in Brazil pay with Pix: they scan a QR code or paste a “copia e cola” code in their bank app and the money arrives in seconds.',
    blocks: [
      {
        t: 'endpoint',
        method: 'POST',
        path: '/v1/payment-sessions',
        summary: 'Create a payment session in BRL with paymentMethod "pix": the response carries the Pix code.',
        limit: '30 requests/min per key',
        headers: ['Authorization', 'Content-Type'],
        optionalHeaders: ['Idempotency-Key'],
      },
      {
        t: 'callout',
        tone: 'info',
        title: 'In short',
        text: 'Use the same call as for cards, price in **BRL**, add `"paymentMethod": "pix"` and the payer’s name, CPF or CNPJ and e-mail. The response has the Pix code in `pix.copyPaste`. The customer pays in their bank app. You get the result by webhook, or by reading the payment.',
      },

      { t: 'sub', id: 'what-is-pix', title: 'What is Pix?' },
      {
        t: 'p',
        text: 'Pix is the instant payment system of Brazil. The customer opens their bank app, scans a QR code or pastes a code, checks the amount and confirms. The money moves in seconds, at any hour, every day.',
      },
      {
        t: 'p',
        text: 'With Cash.ew you do not need a separate contract or a separate integration: it is one more way to pay, in the same API. Pix is the only way to be paid in Brazilian reais.',
      },

      { t: 'sub', id: 'how-it-works', title: 'How it works' },
      {
        t: 'ul',
        ordered: true,
        items: [
          'Your customer chooses **Pix** in your shop and gives their name, CPF or CNPJ and e-mail.',
          'Your server calls `POST /v1/payment-sessions` with `currency: "brl"` and `paymentMethod: "pix"`.',
          'Cash.ew returns the **Pix code** (`pix.copyPaste`) and the `checkoutUrl`. The charge is `pending`.',
          'The customer **scans the QR code or pastes the code** in their bank app and pays. A code can be paid for 24 hours.',
          'Cash.ew confirms the payment, adds it to your balance and tells your server with a **webhook**. You can also read the payment at any time.',
        ],
      },
      { t: 'flow', kind: 'pix' },
      {
        t: 'callout',
        tone: 'good',
        title: 'Nothing to confirm by yourself',
        text: 'Cash.ew checks every Pix payment with the payment network before it counts. A payment is only marked paid when it is confirmed, so you never have to trust the customer’s browser.',
      },

      { t: 'sub', id: 'what-you-need', title: 'What you need' },
      {
        t: 'defs',
        items: [
          [
            'Currency',
            'Brazilian real only. Send `"currency": "brl"`. Pix does not exist in other currencies, and BRL cannot be paid by card.',
          ],
          ['The payer’s CPF or CNPJ', 'Their **CPF** (11 digits) or, for a company, **CNPJ** (14 characters). Pix requires it.'],
          ['The payer’s name and e-mail', 'The full name of the person who pays, and an e-mail address.'],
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
        text: 'Pix in live mode must be switched on for your account. Until it is, live requests answer `503 payments_unavailable`. Test mode always works. Ask support to enable it when you are ready.',
      },

      { t: 'sub', id: 'how-much', title: 'How much the customer pays' },
      {
        t: 'p',
        text: 'There is **no tax on top**: the customer pays your price and **you receive your price**, before Cash.ew’s fee. The fee is calculated on your price. Your rate is in Settings > Pricing.',
      },
      {
        t: 'table',
        caption: 'Examples',
        head: ['You set (amount)', 'The customer pays', 'You receive (before fees)'],
        rows: [1000, 4990, 15_000, 100_000].map((m) => [brl(m), brl(m), brl(m)]),
      },

      { t: 'sub', id: 'create', title: 'Create a Pix payment' },
      { t: 'params', caption: 'Request body', rows: PIX_CREATE_PARAMS },
      { t: 'builder', id: 'create-pix' },
      { t: 'request', caption: 'Pix payment, BRL 150.00', sample: sampleOf(REQ.pixCreate), allLangs: true, panelOnly: true },
      {
        t: 'callout',
        tone: 'info',
        title: 'Retrying safely',
        text: 'Send an `Idempotency-Key` header (like in the example). If your request times out and you send it again with the same key, Cash.ew returns the same payment and the **same code**: it does not create a second one. See [Idempotency & retries](#idempotency).',
      },

      { t: 'sub', id: 'response', title: 'The response' },
      { t: 'response', caption: 'What you’ll see: response 201', code: RES.pixCreated },
      { t: 'params', caption: 'The fields that are new for Pix', rows: PIX_FIELDS },
      {
        t: 'p',
        text: 'The other fields (`id`, `mode`, `amount`, `currency`, `checkoutUrl`, `expiresAt`…) are the same as for any payment session: see [Create a payment](#create-payment).',
      },
      {
        t: 'p',
        text: 'Show the customer the code in `pix.copyPaste` with a copy button, or turn it into a QR code with any QR library. Or send them to `checkoutUrl`, where Cash.ew shows both.',
      },

      { t: 'sub', id: 'hosted', title: 'Or let the customer pay on the hosted page' },
      {
        t: 'p',
        text: 'Do not want to collect the CPF or CNPJ yourself? Create the payment link with `paymentMethods: ["pix"]` (or just `currency: "brl"`) and send the customer to `checkoutUrl`. The page asks for their name, CPF or CNPJ and e-mail, then shows the QR code and the code to copy, and updates by itself when the payment arrives.',
      },
      { t: 'request', caption: 'A link that asks the payer on the hosted page', sample: sampleOf(REQ.pixHosted) },
      { t: 'response', caption: 'What you’ll see: response 201', code: RES.pixHosted },
      {
        t: 'ul',
        items: [
          '`paymentMethods` is a list: `["pix"]`. Pix cannot be offered next to cards, because BRL has no cards. It needs `"currency": "brl"`.',
          'Send either `paymentMethod` or `paymentMethods`, not both. Without either, a BRL payment is a Pix payment.',
          'The page does not ask for the e-mail when you already sent `customerEmail`.',
        ],
      },

      { t: 'sub', id: 'statuses', title: 'The states of a Pix payment' },
      { t: 'pixstates' },
      {
        t: 'table',
        caption: 'What each state means',
        head: ['`pix.status`', '`status` (payment)', 'What it means', 'What to do'],
        rows: [
          ['`pending`', '`open`', 'The code was generated and nobody has paid yet.', 'Wait. Show the code. Do **not** deliver yet.'],
          ['`paid`', '`succeeded`', 'The payment was recognised. The money is in your balance.', 'Deliver the product or service.'],
          [
            '`refund_requested`',
            '`succeeded`',
            'You asked for a full refund and the bank is processing it.',
            'Wait for `refunded`. Do not refund again.',
          ],
          ['`refunded`', '`refunded`', 'The whole amount went back to the customer.', 'Update the order.'],
          [
            '`med`',
            '`succeeded`',
            'The customer’s bank took the money back through the MED (Mecanismo Especial de Devolução) and a chargeback opened.',
            'Answer it in Chargebacks. See “The MED” below.',
          ],
          [
            '`expired`',
            '`expired` or `open`',
            'It can no longer be paid: time ran out, or it was cancelled. No money moved.',
            'Offer a new code.',
          ],
        ],
      },
      {
        t: 'table',
        caption: 'What each state does to your balance',
        head: ['State', 'Your balance'],
        rows: [
          ['`pending`', 'Nothing. It is not a payment yet.'],
          ['`paid`', 'The amount, minus Cash.ew’s fee, is added (pending first, then available after the settlement time).'],
          ['`refund_requested`', 'Nothing changes yet: the money leaves your balance when the refund is confirmed.'],
          ['`refunded`', 'The refunded amount leaves your balance. The fee is not returned.'],
          ['`med`', 'The amount leaves your balance at once, while the chargeback is open. It comes back if it is decided in your favour.'],
          ['`expired`', 'Nothing. No money moved.'],
        ],
      },
      { t: 'table', caption: 'Why a code was not paid (`pix.failureCode`)', head: ['Code', 'Meaning'], rows: failureRows },
      { t: 'response', caption: 'A payment that was paid', code: RES.pixPaid },
      { t: 'response', caption: 'A code that expired', code: RES.pixExpired },
      {
        t: 'callout',
        tone: 'info',
        title: 'There is no “pending payment”',
        text: 'While the customer has not paid, the payment session is `open` and `pix.status` is `pending`: a payment (a `succeeded` one) only exists once money moved. A pending or expired code is never counted in your balance, your reports or your approval rate. The dashboard shows them in the Pix list, so you can follow them.',
      },

      { t: 'sub', id: 'webhooks', title: 'Webhooks for Pix' },
      {
        t: 'p',
        text: 'Pix uses the **same webhooks as every other payment**, signed the same way. Nothing new to set up. The object inside has two extra fields: `paymentMethod` (`"pix"`) and the `pix` object.',
      },
      {
        t: 'table',
        caption: 'When each event is sent',
        head: ['Event', 'When'],
        rows: [
          ['`payment.succeeded`', 'The Pix payment was recognised (`pix.status` is `paid`).'],
          ['`payment.refunded`', 'The bank confirmed a refund (`pix.status` is `refunded`).'],
        ],
      },
      { t: 'response', caption: 'payment.succeeded for a Pix payment', code: RES.pixWebhook },
      {
        t: 'ul',
        items: [
          'Nothing is sent when a code **expires**, and nothing when a **MED** opens: read the payment (`GET /v1/payment-sessions/:id`) to see `pix.status`. A MED also shows in Chargebacks in the dashboard, with an e-mail to you.',
          'Verify the signature and answer `200` quickly: see [Verify signatures](#webhooks-verify).',
          'If you miss a webhook, `GET /v1/payment-sessions/:id` always tells the truth.',
        ],
      },

      { t: 'sub', id: 'refunds', title: 'Refund a Pix payment' },
      {
        t: 'p',
        text: 'A paid Pix payment can be refunded through the API, **in full only**: Pix does not do partial refunds. The refund is requested at once and **confirmed by the bank a little later**, so the answer says `pending`.',
      },
      { t: 'request', caption: 'Refund a Pix payment in full', sample: sampleOf(REQ.pixRefund) },
      { t: 'response', caption: 'What you’ll see (201)', code: RES.pixRefund },
      {
        t: 'ul',
        items: [
          'Send `{}` (no `amount`). An `amount` smaller than the payment is refused: Pix payments are refunded in full.',
          'Right after the request `pix.status` is `refund_requested`. When the bank confirms, it becomes `refunded`, the payment’s `status` becomes `refunded` and `payment.refunded` is sent.',
          'The fee charged on the payment is not returned.',
          'A payment with an open chargeback (a MED) cannot be refunded.',
        ],
      },
      { t: 'response', caption: 'After the request: the payment while the refund is processed', code: RES.pixRefundRequested },
      { t: 'response', caption: 'After the bank confirmed', code: RES.pixRefunded },
      { t: 'response', caption: 'A partial refund is refused', code: RES.pixPartialRefund },

      { t: 'sub', id: 'med', title: 'The MED' },
      {
        t: 'p',
        text: 'The **MED** (Mecanismo Especial de Devolução) lets the customer’s bank take a Pix payment back, for example after a fraud or an error reported by the customer. It is not a refund you decide: it is like a card chargeback.',
      },
      {
        t: 'ul',
        items: [
          '`pix.status` becomes `med` and a **chargeback** opens on the payment. The amount leaves your balance at once.',
          'You are asked to answer it in **Chargebacks** in the dashboard, before the deadline: contest it with an explanation, or accept it. If it is decided in your favour, the money comes back. See the Chargebacks documentation of your dashboard.',
          'The payment’s `status` stays `succeeded`. The chargeback is a record of its own.',
          'No webhook is sent for a MED: you are notified in the dashboard and by e-mail.',
        ],
      },
      { t: 'response', caption: 'A payment that was taken back by the MED', code: RES.pixMed },

      { t: 'sub', id: 'test', title: 'Test Pix' },
      {
        t: 'p',
        text: 'With your **`sk_test_…`** key, Pix runs in a **simulator**: no bank is involved and no money moves. The CPF you send decides what happens, so you can test every case.',
      },
      {
        t: 'table',
        caption: 'Test CPF numbers',
        head: ['CPF', 'What happens', 'When'],
        rows: PIX_TEST_DOCUMENTS.map((d) => [`\`${d.document}\``, d.outcome, d.timing]),
      },
      {
        t: 'ul',
        items: [
          `**Any other valid CPF or CNPJ** is paid after about ${PIX_SIMULATED_PAY_SECONDS} seconds.`,
          `A code nobody pays expires after ${PIX_SIMULATED_EXPIRY_SECONDS} seconds in test mode. The MED opens ${PIX_SIMULATED_MED_SECONDS} seconds after the code was generated. A refund is confirmed about ${PIX_SIMULATED_REFUND_SECONDS} seconds after you request it.`,
          'The simulator sends the **same webhooks** as the real thing, so your whole integration is tested.',
          `The same CPF or CNPJ can ask for at most ${PIX_LIMITS.maxPerDocumentPerHour} codes per hour, and one payment link for at most ${PIX_LIMITS.maxPerSessionPerHour}: use different numbers when you test many payments.`,
          'The hosted page in test mode lists these numbers.',
        ],
      },
      {
        t: 'callout',
        tone: 'good',
        title: 'Try it now',
        text: 'Run the request above, then read the payment two or three times: it moves from `pending` to `paid`. Then refund it and read it again.',
      },

      { t: 'sub', id: 'go-live', title: 'Go live' },
      {
        t: 'checklist',
        steps: [
          { title: 'Verify your account', text: 'Live payments need your identity verification approved. See [Going live](#going-live).' },
          { title: 'Ask for Pix to be enabled', text: 'Contact support so that Pix is switched on for your live account.' },
          { title: 'Use your live key', text: 'Replace `sk_test_…` with `sk_live_…` on your server. Everything else stays the same.' },
          {
            title: 'Add a live webhook endpoint',
            text: 'Webhooks are separate for test and live. Create a live endpoint for `payment.succeeded` and `payment.refunded`.',
            link: { to: '/developers?tab=webhooks', label: 'Open webhooks' },
          },
          {
            title: 'Try one small real payment',
            text: 'Pay R$1.00 yourself with your own bank app and check that the order is delivered once.',
          },
          {
            title: 'Handle every outcome',
            text: 'Show the customer a clear message when a code expires, and let them ask for a new one. Watch Chargebacks for the MED.',
          },
        ],
      },

      { t: 'sub', id: 'errors', title: 'Pix errors' },
      {
        t: 'table',
        caption: 'Pix errors and how to fix them',
        head: ['`error.code`', 'HTTP', 'Why', 'How to fix it'],
        rows: [
          ['`pix_currency_must_be_brl`', '400', 'You asked for Pix with a currency other than BRL.', 'Use `"currency": "brl"` with Pix.'],
          [
            '`brl_requires_pix`',
            '400',
            'You asked for BRL with another method (a card or MB WAY).',
            'BRL is paid only with Pix: use `"paymentMethod": "pix"`, or leave the method out.',
          ],
          [
            '`pix_tax_id_invalid`',
            '400',
            'The CPF or CNPJ is not valid (wrong length or wrong check digits).',
            'Ask the customer to check their CPF (11 digits) or CNPJ (14 characters).',
          ],
          [
            '`pix_phone_invalid`',
            '400',
            'The phone is not a Brazilian mobile number with area code.',
            'Send a number like (11) 91234-5678 (with or without +55), or leave `customer.phone` out.',
          ],
          [
            '`validation_error`',
            '400',
            'Something else is wrong: a missing name or e-mail, both `paymentMethod` and `paymentMethods`, an unknown field, or a refund of only part of the amount.',
            'Read `error.fields` and fix the named fields.',
          ],
          [
            '`payments_unavailable`',
            '503',
            'Pix is not switched on for live mode on your account.',
            'Contact support. Test mode is not affected.',
          ],
          [
            '`processor_unavailable`',
            '503',
            'Pix could not be reached. Nothing was created.',
            'Wait a moment and send the request again (with the same `Idempotency-Key`).',
          ],
          [
            '`rate_limited`',
            '429',
            'Too many requests, or the same CPF or CNPJ asked for too many codes.',
            'Wait. The `Retry-After` header says how long.',
          ],
          [
            '`payment_not_refundable`',
            '409',
            'The payment is not paid, is already refunded or being refunded, has an open chargeback, or the bank cannot refund it now.',
            'Read the payment: `pix.status` says where it stands.',
          ],
        ],
      },
      { t: 'response', caption: 'Example: Pix with another currency', code: RES.pixBrl },
      { t: 'response', caption: 'Example: BRL with another method', code: RES.pixOnlyBrl },
      { t: 'response', caption: 'Example: invalid CPF or CNPJ', code: RES.pixTaxId },

      { t: 'sub', id: 'limits', title: 'Limits and notes' },
      {
        t: 'ul',
        items: [
          '**Brazilian reais only.** Pix exists only in BRL, and BRL is paid only with Pix.',
          '**A code can be paid for 24 hours.** After that `pix.status` is `expired`; the customer needs a new code.',
          '**Whole refunds only.** A Pix payment is refunded in full, and the bank confirms it a little later.',
          '**Amount limits** are set by the customer’s bank (for example at night). A payment above the customer’s limit does not go through, and the code stays `pending` until it expires.',
          '**Your fee** is calculated on your price. See your rates in Settings > Pricing.',
          '**Privacy.** The payer’s name, CPF or CNPJ and e-mail are passed on to process the payment and are not kept. Cash.ew keeps no document number.',
          '**Withdrawals.** Reais you receive are a BRL balance. A withdrawal is paid in USDT: BRL is converted at the rate Cash.ew has set for it, which is shown before you confirm, and the minimum is in BRL. See [Balance](#balance).',
        ],
      },

      { t: 'sub', id: 'faq', title: 'Questions people ask' },
      {
        t: 'defs',
        items: [
          ['Does the customer need an account with Cash.ew?', 'No. They only need a bank app that supports Pix.'],
          [
            'Where does the customer find the code?',
            'On your page, from `pix.copyPaste` (or on the hosted checkout). The customer copies it and pastes it in the “Pix copia e cola” option of their bank app, or scans the QR code.',
          ],
          ['How long does the customer have?', '24 hours. `pix.expiresAt` tells you the exact moment.'],
          ['Can I charge in dollars or euros?', 'Not with Pix. Pix is only in BRL; use cards for USD and EUR.'],
          ['Can I accept cards in BRL?', 'No. BRL is paid only with Pix.'],
          ['Can I refund only part of a Pix payment?', 'No. A Pix payment is refunded in full.'],
          [
            'What is the MED?',
            'A way for the customer’s bank to take a Pix payment back. It opens a chargeback you answer in the dashboard.',
          ],
          ['Do I need a different webhook?', 'No. Pix uses `payment.succeeded` and `payment.refunded`, like cards.'],
        ],
      },
    ],
  },
];
