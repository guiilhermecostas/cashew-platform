import type { MbwayFailureCode, Mode } from '@cashew/shared';

/** Who started the charge and for how much. The customer's NIF and name exist only inside this object, for the call to the payment partner. */
export interface MbwayChargeInput {
  sessionId: string;
  accountId: string;
  mode: Mode;
  /** The BASE amount in cents (VAT is added on top by MB WAY). */
  amount: number;
  description: string | null;
  customer: {
    name: string;
    email: string | null;
    /** `+351912345678` */
    phone: string;
    /** The 9-digit NIF. */
    taxId: string;
  };
  /** Where the payment partner reports the result (our webhook endpoint). */
  postbackUrl: string;
  now: Date;
}

export interface MbwayChargeCreated {
  /** The partner's transaction id (or the simulator's reference). */
  providerRef: string;
  vatRateBps: number;
  vatAmount: number;
  totalAmount: number;
  /** The customer can approve until then. */
  expiresAt: string;
  /** Simulator only. */
  scenario?: string;
}

/** What the payment partner says about a charge right now. The webhook is only a TRIGGER: the booking always follows THIS answer. */
export type MbwayLookup =
  | { state: 'awaiting' }
  | {
      state: 'paid';
      /** The gross amount in cents the partner reports (only with the secret key): must equal our base amount, or our total. Null = not reported. */
      grossAmount: number | null;
      transactionId: string | null;
    }
  | { state: 'failed'; failureCode: MbwayFailureCode }
  | { state: 'expired' }
  /** The partner refunded the charge or the customer disputed it: money moved outside our API; staff are told, nothing is booked. */
  | { state: 'reversed'; kind: 'refunded' | 'chargeback' }
  | { state: 'unknown' };

export interface MbwayLookupContext {
  createdAt: string;
  expiresAt: string;
  scenario: string | null;
  /** The base amount we expect (the simulator reports it back as the gross amount). */
  amount: number;
  now: Date;
}

/** What a webhook from the partner means once its signature is verified: only the id of the transaction to look up. */
export interface MbwayWebhookTrigger {
  transactionId: string;
  /** The partner's own words for the status (audit/debugging only). */
  rawStatus: string | null;
  /** Our reference echoed back, if any (`pay_…`): never trusted, only used to explain an unknown transaction to staff. */
  externalId: string | null;
}

export interface MbwayGateway {
  readonly name: 'eaglepay' | 'sandbox';
  /** True when verifyWebhook can work (a signing secret is configured). */
  readonly webhookConfigured: boolean;
  /** Starts a charge. Throws GatewayError: `unavailable` (retry later) or `rejected` (the partner refused this request). */
  createCharge(input: MbwayChargeInput): Promise<MbwayChargeCreated>;
  lookup(providerRef: string, ctx: MbwayLookupContext): Promise<MbwayLookup>;
  /** Verifies the signature over the RAW body and its age, then returns what to look up. Throws on any problem. */
  verifyWebhook(
    rawBody: Buffer,
    headers: { signature?: string | undefined; timestamp?: string | undefined },
    now?: Date,
  ): MbwayWebhookTrigger;
}
