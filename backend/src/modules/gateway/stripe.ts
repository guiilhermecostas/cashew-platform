import Stripe from 'stripe';
import type { CardBrand, GatewayName, Mode } from '@cashew/shared';
import type { StripeModeConfig } from '../../config/env.js';
import {
  GatewayError,
  type CreateIntentInput,
  type GatewayEvent,
  type GatewayEventType,
  type GatewayIntent,
  type GatewayRefund,
  type PaymentGateway,
} from './types.js';

/** The slice of the Stripe SDK we use. Tests inject a fake with this shape; production uses the real client. */
export interface StripeApi {
  paymentIntents: {
    create(
      params: {
        amount: number;
        currency: string;
        description?: string;
        metadata: Record<string, string>;
      },
      options: { idempotencyKey: string },
    ): Promise<{ id: string; client_secret: string | null }>;
    retrieve(id: string): Promise<{ id: string; client_secret: string | null; status: string }>;
    cancel(id: string, params?: { cancellation_reason?: string }): Promise<{ id: string; status: string }>;
  };
  refunds: {
    create(
      params: { payment_intent: string; amount: number; metadata: Record<string, string> },
      options: { idempotencyKey: string },
    ): Promise<{ id: string; amount: number; status: string | null }>;
  };
  webhooks: { constructEvent(payload: Buffer, header: string, secret: string, tolerance?: number): Stripe.Event };
  /** Used only to check a key before it is saved (see `verifyStripeKey`). */
  balance: { retrieve(): Promise<{ livemode: boolean }> };
  accounts: { retrieve(): Promise<{ id: string }> };
}
export type StripeClientFactory = (secretKey: string) => StripeApi;

/** Official SDK, default API version (we do not pin one: the SDK's types and behaviour move together), bounded retries and timeout. */
export const defaultStripeFactory: StripeClientFactory = (secretKey) =>
  new Stripe(secretKey, { maxNetworkRetries: 2, timeout: 15_000, appInfo: { name: 'Cash.ew' } }) as unknown as StripeApi;

const toBrand = (b: unknown): CardBrand | null => (b === 'visa' || b === 'mastercard' ? b : null);

/** Stripe decline reasons → the small set of codes we store and show. Anything else is a generic decline (no provider detail leaks). */
export function normalizeFailureCode(code: unknown): string {
  return code === 'insufficient_funds' || code === 'expired_card' ? code : 'card_declined';
}

/** Turns any SDK error into a GatewayError carrying only its type/code. */
function wrap(e: unknown): GatewayError {
  if (e instanceof GatewayError) return e;
  const err = e as { type?: unknown; code?: unknown };
  const type = typeof err?.type === 'string' ? err.type : 'unknown';
  const code = typeof err?.code === 'string' ? err.code : '';
  const rejected = type === 'StripeInvalidRequestError' || type === 'StripeCardError' || type === 'StripeIdempotencyError';
  return new GatewayError(rejected ? 'rejected' : 'unavailable', 'Payment provider error', code ? `${type}:${code}` : type);
}

const refId = (v: unknown): string | null =>
  typeof v === 'string'
    ? v
    : v && typeof v === 'object' && typeof (v as { id?: unknown }).id === 'string'
      ? (v as { id: string }).id
      : null;

export class StripeGateway implements PaymentGateway {
  readonly name: GatewayName = 'stripe';
  readonly publishableKey: string;
  private readonly client: StripeApi;
  private readonly webhookSecret: string | undefined;

  constructor(
    readonly mode: Mode,
    cfg: StripeModeConfig,
    factory: StripeClientFactory = defaultStripeFactory,
  ) {
    if (!cfg.secretKey || !cfg.publishableKey) throw new Error(`Stripe ${mode} gateway needs a secret and a publishable key`);
    this.publishableKey = cfg.publishableKey;
    this.webhookSecret = cfg.webhookSecret;
    this.client = factory(cfg.secretKey);
  }
  get webhookConfigured() {
    return !!this.webhookSecret;
  }

  async createIntent(i: CreateIntentInput): Promise<GatewayIntent> {
    // Our metadata first; merchant metadata is namespaced with "m_" so it can never override ours. Stripe keys are limited to 40 chars.
    const metadata: Record<string, string> = { cashew_payment_id: i.paymentId, cashew_account_id: i.accountId, cashew_mode: i.mode };
    for (const [k, v] of Object.entries(i.metadata)) {
      const key = `m_${k}`.slice(0, 40);
      if (!(key in metadata)) metadata[key] = v;
    }
    try {
      const pi = await this.client.paymentIntents.create(
        {
          amount: i.amount,
          currency: i.currency.toLowerCase(),
          // Stripe resolves payment methods from the account's Dashboard settings.
          ...(i.description ? { description: i.description } : {}),
          metadata,
        },
        // Derived from our payment id: a retry (SDK network retry or ours) can never create a second PaymentIntent.
        { idempotencyKey: `cashew_pi_${i.paymentId}` },
      );
      if (!pi.client_secret) throw new GatewayError('unavailable', 'Payment provider error', 'missing_client_secret');
      return { providerRef: pi.id, clientSecret: pi.client_secret };
    } catch (e) {
      throw wrap(e);
    }
  }

  async retrieveClientSecret(providerRef: string): Promise<string> {
    try {
      const pi = await this.client.paymentIntents.retrieve(providerRef);
      if (!pi.client_secret) throw new GatewayError('unavailable', 'Payment provider error', 'missing_client_secret');
      return pi.client_secret;
    } catch (e) {
      throw wrap(e);
    }
  }

  async cancel(providerRef: string): Promise<'canceled' | 'already_succeeded'> {
    try {
      await this.client.paymentIntents.cancel(providerRef, { cancellation_reason: 'abandoned' });
      return 'canceled';
    } catch (e) {
      const err = wrap(e);
      if (err.kind !== 'rejected') throw err;
      // Cancelling is refused when the PaymentIntent already left the cancellable states: find out which one it is.
      try {
        const pi = await this.client.paymentIntents.retrieve(providerRef);
        if (pi.status === 'succeeded') return 'already_succeeded';
        if (pi.status === 'canceled') return 'canceled';
      } catch {
        /* fall through to the original error */
      }
      throw err;
    }
  }

  async refund(i: { providerRef: string; paymentId: string; amount: number; idempotencyKey: string }): Promise<GatewayRefund> {
    try {
      const r = await this.client.refunds.create(
        { payment_intent: i.providerRef, amount: i.amount, metadata: { cashew_payment_id: i.paymentId } },
        { idempotencyKey: i.idempotencyKey },
      );
      if (r.status === 'failed' || r.status === 'canceled')
        throw new GatewayError('rejected', 'Payment provider error', `refund_${r.status}`);
      return { id: r.id, amount: Number(r.amount), status: r.status === 'succeeded' ? 'succeeded' : 'pending' };
    } catch (e) {
      throw wrap(e);
    }
  }

  verifyWebhook(rawBody: Buffer, signature: string | undefined): GatewayEvent {
    if (!this.webhookSecret) throw new GatewayError('unavailable', 'Webhook signing secret not configured');
    if (!signature) throw new GatewayError('rejected', 'Missing signature');
    let event: Stripe.Event;
    try {
      // Default tolerance (5 minutes) rejects replays of old captured requests; the HMAC covers the exact raw bytes.
      event = this.client.webhooks.constructEvent(rawBody, signature, this.webhookSecret);
    } catch (e) {
      throw new GatewayError('rejected', 'Invalid signature', wrap(e).detail);
    }
    return normalizeEvent(event);
  }
}

const NONE = {
  providerRef: null,
  amount: 0,
  currency: '',
  brand: null,
  failureCode: null,
  refundedAmount: 0,
  disputeId: null,
  disputeReason: null,
  disputeOutcome: null,
  paymentId: null,
  mode: null,
};

/** The provider's dispute reasons in our neutral vocabulary (anything unknown is `general`: the merchant is asked to answer all the same). */
const DISPUTE_REASONS: Record<string, string> = {
  fraudulent: 'fraudulent',
  unrecognized: 'unrecognized',
  product_not_received: 'product_not_received',
  product_unacceptable: 'product_unacceptable',
  duplicate: 'duplicate',
  subscription_canceled: 'subscription_canceled',
  credit_not_processed: 'credit_not_processed',
};

export function normalizeEvent(event: Stripe.Event): GatewayEvent {
  const base = (type: GatewayEventType) => ({ id: event.id, type, rawType: event.type, ...NONE });
  switch (event.type) {
    case 'payment_intent.succeeded':
    case 'payment_intent.payment_failed':
    case 'payment_intent.canceled': {
      const pi = event.data.object;
      const charge = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
      const type: GatewayEventType =
        event.type === 'payment_intent.succeeded'
          ? 'payment_succeeded'
          : event.type === 'payment_intent.canceled'
            ? 'payment_canceled'
            : 'payment_failed';
      return {
        ...base(type),
        providerRef: pi.id,
        amount: Number(pi.amount),
        currency: String(pi.currency).toUpperCase(),
        brand: toBrand(charge?.payment_method_details?.card?.brand),
        failureCode:
          type === 'payment_failed' ? normalizeFailureCode(pi.last_payment_error?.decline_code ?? pi.last_payment_error?.code) : null,
        paymentId: pi.metadata?.cashew_payment_id ?? null,
        mode: pi.metadata?.cashew_mode ?? null,
      };
    }
    case 'charge.succeeded': {
      const c = event.data.object;
      return {
        ...base('card_details'),
        providerRef: refId(c.payment_intent),
        amount: Number(c.amount),
        currency: String(c.currency).toUpperCase(),
        brand: toBrand(c.payment_method_details?.card?.brand),
        paymentId: c.metadata?.cashew_payment_id ?? null,
        mode: c.metadata?.cashew_mode ?? null,
      };
    }
    case 'charge.refunded': {
      const c = event.data.object;
      return {
        ...base('payment_refunded'),
        providerRef: refId(c.payment_intent),
        amount: Number(c.amount),
        currency: String(c.currency).toUpperCase(),
        refundedAmount: Number(c.amount_refunded),
        paymentId: c.metadata?.cashew_payment_id ?? null,
        mode: c.metadata?.cashew_mode ?? null,
      };
    }
    case 'charge.dispute.created':
    case 'charge.dispute.closed': {
      const d = event.data.object;
      const closed = event.type === 'charge.dispute.closed';
      // A dispute closed in a way that is neither a win nor a loss (a warning, a refund) changes nothing for us.
      if (closed && d.status !== 'won' && d.status !== 'lost') return base('ignored');
      return {
        ...base(closed ? 'dispute_closed' : 'dispute_opened'),
        providerRef: refId(d.payment_intent),
        amount: Number(d.amount),
        currency: String(d.currency).toUpperCase(),
        disputeId: typeof d.id === 'string' ? d.id : null,
        disputeReason: DISPUTE_REASONS[String(d.reason)] ?? 'general',
        disputeOutcome: closed ? (d.status === 'won' ? 'won' : 'lost') : null,
      };
    }
    default:
      return base('ignored');
  }
}

/** What Stripe said about a secret key. */
export interface StripeKeyVerification {
  /** The Stripe account the key belongs to (`acct_…`), or null when a restricted key may not read it (informational). */
  providerAccount: string | null;
  livemode: boolean;
}

/**
 * Asks Stripe whether a secret key works, and which mode it is for, BEFORE it is saved: a key Stripe refuses is never stored and a live key can
 * never be saved as a test key. Reading the balance needs the "Balance: read" permission on a restricted key. Throws a {@link GatewayError}:
 * `rejected` (Stripe refused the key, or it belongs to the other mode) or `unavailable` (Stripe could not be reached: try again). Only the SDK's
 * error type is kept, never its message (it can echo part of the key).
 */
export async function verifyStripeKey(factory: StripeClientFactory, secretKey: string, mode: Mode): Promise<StripeKeyVerification> {
  const client = factory(secretKey);
  let livemode: boolean;
  try {
    livemode = (await client.balance.retrieve()).livemode === true;
  } catch (e) {
    const type = typeof (e as { type?: unknown })?.type === 'string' ? (e as { type: string }).type : 'unknown';
    const refused = type === 'StripeAuthenticationError' || type === 'StripePermissionError' || type === 'StripeInvalidRequestError';
    throw new GatewayError(refused ? 'rejected' : 'unavailable', 'Stripe could not verify this key', type);
  }
  if (livemode !== (mode === 'live')) throw new GatewayError('rejected', 'The key belongs to the other mode', 'livemode_mismatch');
  let providerAccount: string | null = null;
  try {
    const id = (await client.accounts.retrieve()).id;
    providerAccount = typeof id === 'string' && /^acct_[A-Za-z0-9]{6,60}$/.test(id) ? id : null;
  } catch {
    /* a restricted key may not read the account: the id is informational only */
  }
  return { providerAccount, livemode };
}
