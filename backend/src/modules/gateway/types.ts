import type { CardBrand, GatewayName, Mode } from '@cashew/shared';

export interface CreateIntentInput {
  paymentId: string;
  accountId: string;
  mode: Mode;
  /** Integer minor units. */
  amount: number;
  /** Uppercase ISO code (USD | EUR). */
  currency: 'USD' | 'EUR';
  description: string | null;
  /** Merchant metadata (already validated). */
  metadata: Record<string, string>;
}
export interface GatewayIntent {
  providerRef: string;
  /** Handed to the browser so Stripe's Payment Element can confirm the payment. Never stored. */
  clientSecret: string;
}
export interface GatewayRefund {
  id: string;
  amount: number;
  status: 'succeeded' | 'pending';
}

/** What a gateway webhook means for us, independent of the provider's wire format. */
export type GatewayEventType =
  | 'payment_succeeded'
  | 'payment_failed'
  | 'payment_canceled'
  | 'payment_refunded'
  | 'card_details'
  | 'dispute_opened'
  | 'dispute_closed'
  | 'ignored';
export interface GatewayEvent {
  /** Provider event id (dedupe key). */
  id: string;
  type: GatewayEventType;
  /** The provider's own type string, for audit/debugging only. */
  rawType: string;
  providerRef: string | null;
  /** Amount of the payment (not of the refund), minor units. */
  amount: number;
  currency: string;
  brand: CardBrand | null;
  /** Normalised failure reason (see FAILURE_CODES), only for payment_failed. */
  failureCode: string | null;
  /** payment_refunded: total refunded so far on the payment (minor units). */
  refundedAmount: number;
  /** dispute_opened / dispute_closed: the provider's own id of the dispute (our dedupe key), the neutral reason, and how it ended. */
  disputeId: string | null;
  disputeReason: string | null;
  disputeOutcome: 'won' | 'lost' | null;
  /** Our own references echoed back by the provider (cashew_payment_id / cashew_mode), if present. */
  paymentId: string | null;
  mode: string | null;
}

/** A gateway failure with a client-safe classification. The provider's message is never forwarded. */
export class GatewayError extends Error {
  constructor(
    /** rejected = the provider refused this request (do not blindly retry); unavailable = network/5xx/timeout (retry later). */
    public readonly kind: 'rejected' | 'unavailable',
    message = 'Payment provider error',
    /** Provider error type/code only (e.g. "StripeCardError:card_declined"): safe to log, never contains secrets or user data. */
    public readonly detail?: string,
  ) {
    super(message);
  }
}

export interface PaymentGateway {
  readonly name: GatewayName;
  readonly mode: Mode;
  /** Safe to send to browsers. Never the secret key. */
  readonly publishableKey: string;
  /** True when verifyWebhook can work (a signing secret is configured). */
  readonly webhookConfigured: boolean;
  createIntent(input: CreateIntentInput): Promise<GatewayIntent>;
  retrieveClientSecret(providerRef: string): Promise<string>;
  /** Stops a payment that must not be paid any more (expiry). `already_succeeded` = it was paid in the meantime: do not expire it. */
  cancel(providerRef: string): Promise<'canceled' | 'already_succeeded'>;
  refund(input: { providerRef: string; paymentId: string; amount: number; idempotencyKey: string }): Promise<GatewayRefund>;
  /** Verifies the provider's signature over the RAW body, then normalises the event. Throws on any problem. */
  verifyWebhook(rawBody: Buffer, signature: string | undefined): GatewayEvent;
}
