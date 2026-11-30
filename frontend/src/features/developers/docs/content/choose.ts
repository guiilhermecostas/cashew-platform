import { MBWAY_TEST_NUMBERS, PIX_TEST_DOCUMENTS } from '@cashew/shared';
import { REQ } from './examples';
import type { DocSection, Req } from './model';

/**
 * "What do you want to accept?": the chooser of the documentation. PURE DATA (like every other topic): the interactive component (`Chooser.tsx`), the search and the
 * AI kit's Markdown all read this one list, so what the chooser says can never drift from the guide it points at.
 *
 * A reader picks where their customers are (a region), then how they pay (a method offered in that region), and sees the exact request, the facts that matter and a
 * link to the full guide. The facts are short on purpose: the guide has the detail.
 */
export interface Region {
  id: 'anywhere' | 'portugal' | 'brazil';
  label: string;
  /** Currency and country, one line. */
  detail: string;
}
export const REGIONS: readonly Region[] = [
  { id: 'anywhere', label: 'Anywhere in the world', detail: 'Your customers pay in US dollars or euros.' },
  { id: 'portugal', label: 'Portugal', detail: 'Your customers pay in euros.' },
  { id: 'brazil', label: 'Brazil', detail: 'Your customers pay in Brazilian reais.' },
];

export interface AcceptOption {
  id: 'card' | 'mbway' | 'pix';
  /** The regions that can pay this way (it is listed under each of them). */
  regions: ReadonlyArray<Region['id']>;
  label: string;
  /** One sentence: what the customer does. */
  summary: string;
  /** The currencies, as written in `currency` (lower case). */
  currency: string;
  /** The guide: a topic id, and the sub-section the facts are explained in. */
  topic: string;
  /** The title of the guide (a test keeps it equal to the topic's own title). */
  guideTitle: string;
  /** Label of the link to the guide. */
  guide: string;
  request: { caption: string; req: Req };
  /** The facts that matter, as label and text (the text uses the usual inline Markdown subset). */
  facts: Array<[string, string]>;
}

const numbers = (list: ReadonlyArray<{ phone: string }>) => `\`${list[0]!.phone}\``;

export const ACCEPT_OPTIONS: readonly AcceptOption[] = [
  {
    id: 'card',
    regions: ['anywhere', 'portugal'],
    label: 'Cards, Apple Pay and Google Pay',
    summary: 'The customer pays with a Visa or Mastercard card, or with Apple Pay or Google Pay, on the Cash.ew hosted checkout.',
    currency: 'usd, eur',
    topic: 'cards',
    guideTitle: 'Cards, Apple Pay and Google Pay',
    guide: 'Open the cards guide',
    request: { caption: 'A card payment in USD', req: REQ.createUsd },
    facts: [
      ['Currency', '`usd` or `eur`. Amounts are in cents; the minimum is `50`.'],
      ['What you send', 'Nothing extra: `paymentMethod` is left out, because card is the default. Send the customer to `checkoutUrl`.'],
      [
        'What the customer gives',
        'Their card, typed into Cash.ew’s secure card fields (or Apple Pay or Google Pay). It never reaches your server.',
      ],
      ['Test data', 'The Cash.ew test cards, for example `4242 4242 4242 4242`.'],
      ['States', '`open`, then `succeeded` or `failed`; a `succeeded` payment can become `refunded`.'],
      ['Webhooks', '`payment.succeeded`, `payment.failed` and `payment.refunded`.'],
      ['Refunds', 'Full or partial, through the API. The result is immediate.'],
      ['Limits', 'Cards work in USD and EUR. They are not available in BRL.'],
    ],
  },
  {
    id: 'mbway',
    regions: ['portugal'],
    label: 'MB WAY',
    summary: 'The customer types their Portuguese mobile number and approves the payment in the MB WAY app.',
    currency: 'eur',
    topic: 'mbway',
    guideTitle: 'MB WAY (Portugal)',
    guide: 'Open the MB WAY guide',
    request: { caption: 'An MB WAY payment, EUR 100.00', req: REQ.mbwayCreate },
    facts: [
      ['Currency', '`eur` only. Any other currency answers `mbway_currency_must_be_eur`.'],
      [
        'What you send',
        '`paymentMethod: "mbway"` and `customer` with `name`, `phone` and `taxId` (their NIF); or `paymentMethods` and let the hosted page ask.',
      ],
      ['What the customer gives', 'A Portuguese mobile number and their NIF; then they approve in the MB WAY app.'],
      ['Test data', `The simulator’s phone numbers, for example ${numbers(MBWAY_TEST_NUMBERS)} (approved after about 5 seconds).`],
      ['States', '`open` while the customer is asked, then `succeeded` or `failed` (declined, rejected or expired).'],
      ['Webhooks', '`payment.succeeded` and `payment.failed`.'],
      ['Refunds', 'Not through the API: a refund answers `409 payment_not_refundable`. Contact support.'],
      [
        'Limits',
        '23% VAT is added on top of your price and paid by the customer; you receive your price. The same phone can be asked 3 times per hour.',
      ],
    ],
  },
  {
    id: 'pix',
    regions: ['brazil'],
    label: 'Pix',
    summary: 'The customer scans a QR code or pastes a “copia e cola” code in their bank app and pays on the spot.',
    currency: 'brl',
    topic: 'pix',
    guideTitle: 'Pix (Brazil)',
    guide: 'Open the Pix guide',
    request: { caption: 'A Pix payment, BRL 150.00', req: REQ.pixCreate },
    facts: [
      [
        'Currency',
        '`brl` only, and Pix is the only way to be paid in BRL. Pix in another currency answers `pix_currency_must_be_brl`; BRL with another method answers `brl_requires_pix`.',
      ],
      [
        'What you send',
        '`paymentMethod: "pix"` and `customer` with `name` and `taxId` (their CPF or CNPJ), plus an e-mail in `customerEmail`; or `paymentMethods: ["pix"]` and let the hosted page ask.',
      ],
      ['What the customer gives', 'Their name, CPF or CNPJ and e-mail; then they pay the code in their bank app.'],
      ['Test data', `The simulator’s CPF numbers, for example \`${PIX_TEST_DOCUMENTS[0]!.document}\` (paid after about 5 seconds).`],
      [
        'States',
        '`pending`, then `paid` or `expired`; a paid charge can be `refund_requested` then `refunded`, or `med` when the customer’s bank takes it back.',
      ],
      [
        'Webhooks',
        '`payment.succeeded` when it is paid and `payment.refunded` when a refund is confirmed. Nothing is sent when a code expires.',
      ],
      ['Refunds', 'Through the API, the whole amount only. The bank confirms it a little later.'],
      ['Limits', 'No tax is added: the customer pays your price. A code can be paid for 24 hours.'],
    ],
  },
];

/** The options of a region, in the order they are shown. */
export const optionsOf = (region: Region['id']): AcceptOption[] => ACCEPT_OPTIONS.filter((o) => o.regions.includes(region));

/** The topic of the chooser (the interactive block does the work; the Markdown export prints every option, see llm.ts). */
export const chooseSections = (): DocSection[] => [
  {
    id: 'accept',
    title: 'What do you want to accept?',
    lead: 'Pick where your customers are and how they pay: you get the exact request, the rules that matter and the guide to follow.',
    blocks: [
      { t: 'chooser' },
      {
        t: 'callout',
        tone: 'info',
        title: 'One API for every method',
        text: 'Cards, MB WAY and Pix all use the same call, `POST /v1/payment-sessions`, the same webhooks and the same way to read the result. What changes is the currency, the `paymentMethod` and the `customer`.',
      },
      { t: 'sub', id: 'compare', title: 'At a glance' },
      {
        t: 'table',
        caption: 'Which method for which customer',
        head: ['Method', 'Country', 'Currency', '`paymentMethod`', 'The customer', 'Refunds through the API'],
        rows: [
          ['Cards', 'Anywhere', '`usd`, `eur`', 'omit it (card is the default)', 'Yes, full or partial'],
          ['Apple Pay and Google Pay', 'Anywhere', '`usd`, `eur`', 'omit it: they are part of the card form', 'Yes, full or partial'],
          ['MB WAY', 'Portugal', '`eur`', '`mbway`', 'name, phone and NIF', 'No'],
          ['Pix', 'Brazil', '`brl`', '`pix`', 'name, CPF or CNPJ and e-mail', 'Yes, the whole amount'],
        ],
      },
      {
        t: 'ul',
        items: [
          'You can offer **several ways on one link**: `paymentMethods: ["card","mbway"]` for euros. Pix is on its own, because it is the only way to pay in BRL.',
          'The **currency decides the method**: `brl` is always Pix, and a Pix request in another currency is refused.',
          'Test mode needs no real card, phone or bank: each guide has its test data.',
        ],
      },
    ],
  },
];
