/**
 * The three example checkouts, described: their names, what each one is, and the exact request the "Try this
 * checkout in test mode" button sends. The files of each project are composed in project.ts.
 */
import type { DashboardCreateSessionRequestSchema } from '@cashew/shared';
import type { z } from 'zod';
import { msg } from '../../../i18n/runtime';

export const VARIANT_IDS = ['card', 'wallets', 'mbway'] as const;
export type VariantId = (typeof VARIANT_IDS)[number];
export const DEFAULT_VARIANT: VariantId = 'card';
export const isVariantId = (value: unknown): value is VariantId => VARIANT_IDS.includes(value as VariantId);

/** The folder name of the project and the base of its zip file name. */
export const projectName = (id: VariantId) => `cashew-example-shop-${id}`;
export const zipFilename = (id: VariantId) => `${projectName(id)}.zip`;

export interface VariantInfo {
  /** Short name on the switcher. */
  label: string;
  /** What this example is (marked text with <b> and <code>). */
  description: string;
}

export const VARIANTS: Record<VariantId, VariantInfo> = {
  card: {
    label: msg('Card'),
    description: msg(
      'The customer pays by card on the Cash.ew hosted checkout. The shop sends no <code>paymentMethod</code>: card is the default. The checkout shows the card form; you never build one.',
    ),
  },
  wallets: {
    label: msg('Card, Apple Pay and Google Pay'),
    description: msg(
      'The same API call as the card project, so <b>no extra code is needed</b>: Apple Pay and Google Pay are part of the card form of the Cash.ew checkout, which shows them by itself where the customer’s browser and wallet support them. This project is a separate, minimal variant with its own page copy and a wallet checklist in its README.',
    ),
  },
  mbway: {
    label: msg('MB WAY'),
    description: msg(
      'For customers in Portugal, in euros only. The shop page collects name, Portuguese mobile number and NIF, and the server sends <code>paymentMethod: "mbway"</code> with the <code>customer</code>. The customer approves in the MB WAY app. Portuguese VAT of 23% is added on top of the price and paid by the customer; you receive the price. Set <code>PAYMENT_METHODS=card,mbway</code> to let the customer choose on the checkout instead.',
    ),
  },
};

export type SessionRequest = z.input<typeof DashboardCreateSessionRequestSchema>;

/** The documented MB WAY test customer: the number that gets approved after about 5 seconds, and an NIF with a valid check digit. */
export const MBWAY_TEST_CUSTOMER = { name: 'Ana Teste', phone: '+351910000001', taxId: '123456789' } as const;
/** The MB WAY example offers the card as well, and the customer chooses on the hosted page (PAYMENT_METHODS=card,mbway in the project). */
export type MbwayChoice = 'mbway' | 'card,mbway';

/**
 * The body the example sends to the dashboard endpoint: what the example server sends to `POST /v1/payment-sessions`, plus `mode: "test"`
 * (the dashboard endpoint needs it; the API takes it from the key). No secret key is involved: the call is made with the signed-in session.
 */
export function sampleRequest(id: VariantId, choice: MbwayChoice = 'mbway'): SessionRequest {
  if (id === 'mbway') {
    return {
      mode: 'test',
      amount: 1200,
      currency: 'eur',
      description: 'Orange mug x 1',
      metadata: { order_id: 'ord_example', product_id: 'mug' },
      ...(choice === 'mbway' ? { paymentMethod: 'mbway', customer: MBWAY_TEST_CUSTOMER } : { paymentMethods: ['card', 'mbway'] }),
    };
  }
  return {
    mode: 'test',
    amount: 2500,
    currency: 'usd',
    description: 'Cash.ew T-shirt x 1',
    metadata: { order_id: 'ord_example', product_id: 'tee' },
  };
}
