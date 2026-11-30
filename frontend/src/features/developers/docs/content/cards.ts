import { TEST_CARDS } from '@cashew/shared';
import type { DocSection } from './model';
import { REQ, RES, sampleOf } from './examples';

/**
 * Cards, Apple Pay and Google Pay: the guide of the most common way to be paid. The calls themselves are documented once, in "Create a payment"
 * and the topics next to it; this topic says WHICH of them a card integration needs and what is specific to cards.
 */
export const cardsSections = (): DocSection[] => [
  {
    id: 'cards',
    title: 'Cards, Apple Pay and Google Pay',
    lead: 'Accept Visa and Mastercard cards in US dollars and euros, with Apple Pay and Google Pay on the same checkout. Your server never sees a card number.',
    blocks: [
      {
        t: 'callout',
        tone: 'info',
        title: 'In short',
        text: 'Create a payment session in `usd` or `eur` **without** a `paymentMethod`, and send the customer to `checkoutUrl`. Cash.ew collects the card on its own page and tells you the result. Cards are not available in BRL: for Brazil see [Pix (Brazil)](#pix).',
      },

      { t: 'sub', id: 'how-it-works', title: 'How it works' },
      {
        t: 'ul',
        ordered: true,
        items: [
          'Your server calls `POST /v1/payment-sessions` with the amount and the currency.',
          'Cash.ew returns a `checkoutUrl`. You send the customer there.',
          'The customer pays on the hosted page: card number, or Apple Pay or Google Pay where their browser and wallet support them.',
          'Cash.ew confirms the payment with the card network, books it and tells your server by **webhook**. You can also read the payment at any time.',
        ],
      },
      { t: 'flow' },

      { t: 'sub', id: 'currencies', title: 'Currencies' },
      {
        t: 'table',
        caption: 'Where cards work',
        head: ['Currency', '`currency` value', 'Minimum amount', 'Cards'],
        rows: [
          ['US dollar', '`usd`', '`50` (0.50)', 'Yes'],
          ['Euro', '`eur`', '`50` (0.50)', 'Yes'],
          ['Brazilian real', '`brl`', 'not applicable', 'No: BRL is paid with Pix only'],
        ],
      },
      {
        t: 'p',
        text: 'Amounts are integers in minor units: `2500` is 25.00. The currency is case-insensitive; responses use upper case.',
      },

      { t: 'sub', id: 'create', title: 'Create a card payment' },
      {
        t: 'p',
        text: 'This is the call of [Create a payment](#create-payment): nothing about the card goes in it. Leave `paymentMethod` out (card is the default).',
      },
      { t: 'request', caption: 'Card payment, USD 25.00', sample: sampleOf(REQ.createUsd), allLangs: true },
      { t: 'request', caption: 'Card payment, EUR 19.99', sample: sampleOf(REQ.createEur) },
      { t: 'response', caption: 'What you’ll see: response 201', code: RES.session },
      {
        t: 'p',
        text: 'Send the customer to `checkoutUrl`. The fields, the statuses and the errors are in [Create a payment](#create-payment) and [Retrieve a payment](#retrieve-payment).',
      },

      { t: 'sub', id: 'wallets', title: 'Apple Pay and Google Pay' },
      {
        t: 'p',
        text: 'Apple Pay and Google Pay are part of the card form of the hosted checkout. **There is nothing to add to your integration**: no extra field, no extra call.',
      },
      {
        t: 'ul',
        items: [
          'They appear only where the customer’s browser, device and wallet support them (for example Apple Pay in Safari on an iPhone or a Mac, Google Pay in Chrome).',
          'They use the same currencies, the same webhooks and the same refunds as a card.',
          'For your server the payment is a card payment: the response is the same.',
        ],
      },

      { t: 'sub', id: 'test', title: 'Test cards' },
      {
        t: 'p',
        text: 'With your `sk_test_…` key no real card is charged. Use the test cards on the hosted page; any future expiry, any CVC and any postal code work.',
      },
      { t: 'testcards' },
      {
        t: 'ul',
        items: [`There are ${TEST_CARDS.length} test cards: they cover an approved payment, 3-D Secure and the common declines.`],
      },

      { t: 'sub', id: 'statuses', title: 'Statuses and what to do' },
      {
        t: 'table',
        caption: 'What each status means',
        head: ['`status`', 'What it means', 'What to do'],
        rows: [
          ['`open`', 'The customer has not paid yet.', 'Wait. Do **not** deliver yet.'],
          ['`succeeded`', 'The card was charged. The money is in your balance.', 'Deliver the product or service.'],
          ['`failed`', 'The card was declined.', 'Tell the customer. They can try again on the same link.'],
          ['`refunded`', 'The whole amount was returned.', 'Update the order.'],
          ['`expired`', 'The link was not paid within 24 hours.', 'Create a new payment session.'],
        ],
      },

      { t: 'sub', id: 'webhooks', title: 'Webhooks, refunds and limits' },
      {
        t: 'ul',
        items: [
          'Webhooks: `payment.succeeded`, `payment.failed` and `payment.refunded`. See [Webhooks overview](#webhooks-overview).',
          'Refunds: full or partial, through `POST /v1/payment-sessions/:id/refunds`. See [Refunds](#refunds).',
          'Live payments need your identity verification approved. See [Going live](#going-live).',
        ],
      },
    ],
  },
];
