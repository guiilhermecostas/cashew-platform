import type { Mode, PixFailureCode } from '@cashew/shared';

/** Who is asked to pay and how much. The payer's name, document and e-mail exist only inside this object, for the call to the payment partner. */
export interface PixChargeInput {
  sessionId: string;
  accountId: string;
  mode: Mode;
  /** In centavos (BRL). There is no tax on top: this is what the customer pays. */
  amount: number;
  description: string | null;
  customer: {
    name: string;
    email: string;
    /** CPF (11 digits) or CNPJ (14 characters), digits and letters only. */
    taxId: string;
    /** `5511912345678`, when the payer gave one. */
    phone: string | null;
  };
  /** The payer's IP address, when known (the partner's anti-fraud may use it). */
  ip: string | null;
  /**
   * The store's own mobile number (`5511912345678`), used ONLY when the partner insists on a phone and the payer gave none: the API never asked for one,
   * so a store that integrated without it must not start failing.
   */
  fallbackPhone?: string | null;
  /** Likewise for the address: the address the request itself came from (an API call: the store's server), used ONLY when the partner insists on one. */
  fallbackIp?: string | null;
  /** Where the partner reports changes of this charge (our webhook, with a token only we can make). */
  postbackUrl: string;
  /** How many days the code can be paid. */
  expiresInDays: number;
  now: Date;
}

export interface PixChargeCreated {
  /** The partner's code of the payment (or the simulator's reference). */
  providerRef: string;
  /** The "copia e cola" code. */
  copyPaste: string;
  /** The QR code as a `data:image/png;base64,…` URI, when the partner gives one. */
  qrImage: string | null;
  /** The code can be paid until then. */
  expiresAt: string;
  /** Simulator only. */
  scenario?: string;
}

/**
 * What the payment partner says about a charge right now. The webhook is only a TRIGGER: the booking always follows THIS answer.
 *  - `paid`             money was received; `paidAmount` is what the partner reports in centavos (null = not reported): it must equal our amount;
 *  - `refund_requested` / `refunded`  the refund of the whole amount is under way / done;
 *  - `refund_failed`    a requested refund did not happen: the charge is `paid` again and staff are told;
 *  - `med`              the customer's bank took it back (MED / dispute / chargeback);
 *  - `partial_refund`   the partner refunded part of it: money moved outside our rules, staff are told, nothing is booked;
 *  - `expired`          it can no longer be paid (`canceled` = cancelled by the partner or its anti-fraud, otherwise time ran out);
 *  - `unknown`          the partner's answer was not understood: nothing is changed and it is asked again.
 */
export type PixLookup =
  | { state: 'awaiting' }
  | { state: 'paid'; paidAmount: number | null }
  | { state: 'refund_requested' }
  | { state: 'refunded' }
  | { state: 'refund_failed' }
  | { state: 'med' }
  | { state: 'partial_refund' }
  | { state: 'expired'; reason: PixFailureCode }
  /** `why` is a short, safe summary of what was not understood (fixed words only, never anything about the payer): it goes to the log. */
  | { state: 'unknown'; why?: string };

export interface PixLookupContext {
  createdAt: string;
  expiresAt: string;
  paidAt: string | null;
  scenario: string | null;
  /** Our amount (the simulator reports it back as the paid amount). */
  amount: number;
  /** The status our charge has now: the simulator's timeline continues from it. */
  status: 'pending' | 'paid' | 'refund_requested' | 'refunded' | 'med' | 'expired';
  /** When a refund was requested, if one was (the simulator confirms it a few seconds later). */
  refundRequestedAt: string | null;
  now: Date;
}

export interface PixGateway {
  /** `pix` = the payment partner (live), `sandbox` = the built-in simulator (test mode). */
  readonly name: 'pix' | 'sandbox';
  /** Starts a charge. Throws GatewayError: `unavailable` (retry later) or `rejected` (the partner refused this request). */
  createCharge(input: PixChargeInput): Promise<PixChargeCreated>;
  lookup(providerRef: string, ctx: PixLookupContext): Promise<PixLookup>;
  /** Asks for the whole amount to be refunded. The partner answers later: the outcome arrives through `lookup`. `not_allowed` = it cannot be refunded now. */
  refund(providerRef: string, ctx?: Pick<PixLookupContext, 'status'>): Promise<'requested' | 'not_allowed'>;
}
