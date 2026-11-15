import Stripe from 'stripe';
import type { StripeApi } from '../src/modules/gateway/stripe.js';

/** A real Stripe client used ONLY for its offline webhook helpers (signature generation and verification). It never makes a request. */
const offline = new Stripe('sk_test_offline0001');

/** In-memory stand-in for the Stripe SDK: records every call and can be told to fail. Webhook verification is the REAL implementation. */
export class FakeStripe implements StripeApi {
  created: { params: Parameters<StripeApi['paymentIntents']['create']>[0]; options: { idempotencyKey: string } }[] = [];
  refundsCreated: { params: Parameters<StripeApi['refunds']['create']>[0]; options: { idempotencyKey: string } }[] = [];
  cancelled: string[] = [];
  retrieved: string[] = [];
  failCreate: 'rejected' | 'unavailable' | null = null;
  failRefund: 'rejected' | 'unavailable' | null = null;
  /** What cancel() does: succeed, or throw an invalid-request error while the PaymentIntent has this status. */
  cancelFails: 'succeeded' | 'canceled' | null = null;
  /** One counter for every fake: two clients (a rotated key) must never hand out the same PaymentIntent id. */
  private static seq = 0;
  private byKey = new Map<string, { id: string; client_secret: string }>();

  private err(kind: 'rejected' | 'unavailable') {
    return Object.assign(new Error('provider said: sk_test_LEAK 4242424242424242'), {
      type: kind === 'rejected' ? 'StripeInvalidRequestError' : 'StripeAPIError',
      code: kind === 'rejected' ? 'resource_missing' : undefined,
    });
  }

  paymentIntents: StripeApi['paymentIntents'] = {
    create: async (params, options) => {
      if (this.failCreate) throw this.err(this.failCreate);
      this.created.push({ params, options });
      const existing = this.byKey.get(options.idempotencyKey);
      if (existing) return existing;
      const n = ++FakeStripe.seq;
      const pi = { id: `pi_fake_${n}`, client_secret: `pi_fake_${n}_secret_xyz` };
      this.byKey.set(options.idempotencyKey, pi);
      return pi;
    },
    retrieve: async (id) => {
      this.retrieved.push(id);
      return { id, client_secret: `${id}_secret_xyz`, status: this.cancelFails ?? 'requires_payment_method' };
    },
    cancel: async (id) => {
      if (this.cancelFails) throw this.err('rejected');
      this.cancelled.push(id);
      return { id, status: 'canceled' };
    },
  };
  refunds: StripeApi['refunds'] = {
    create: async (params, options) => {
      if (this.failRefund) throw this.err(this.failRefund);
      this.refundsCreated.push({ params, options });
      return { id: `re_fake_${this.refundsCreated.length}`, amount: params.amount, status: 'succeeded' };
    },
  };
  webhooks = offline.webhooks as unknown as StripeApi['webhooks'];

  // ── checking a key before it is saved (see verifyStripeKey) ─────────────
  /** What `balance.retrieve()` answers: the mode Stripe says the key belongs to. */
  livemode = false;
  accountId: string = 'acct_fake0001';
  /** How the check fails: Stripe refuses the key, a restricted key lacks the permission, or Stripe cannot be reached. */
  failBalance: 'auth' | 'permission' | 'network' | null = null;
  /** A restricted key may not read the account: the id is then unknown (informational). */
  failAccount = false;
  balanceCalls = 0;
  balance: StripeApi['balance'] = {
    retrieve: async () => {
      this.balanceCalls++;
      if (this.failBalance)
        throw Object.assign(new Error('provider said: sk_test_LEAK'), {
          type: { auth: 'StripeAuthenticationError', permission: 'StripePermissionError', network: 'StripeConnectionError' }[
            this.failBalance
          ],
        });
      return { livemode: this.livemode };
    },
  };
  accounts: StripeApi['accounts'] = {
    retrieve: async () => {
      if (this.failAccount) throw Object.assign(new Error('provider said: sk_test_LEAK'), { type: 'StripePermissionError' });
      return { id: this.accountId };
    },
  };
}

/** A Stripe event envelope (the parts our code reads). */
export const stripeEvent = (type: string, object: Record<string, unknown>, id = `evt_${Math.random().toString(36).slice(2)}`) => ({
  id,
  object: 'event',
  api_version: '2025-01-01',
  created: Math.floor(Date.now() / 1000),
  livemode: false,
  pending_webhooks: 1,
  request: { id: null, idempotency_key: null },
  type,
  data: { object },
});

export const paymentIntent = (o: {
  id: string;
  amount: number;
  currency: string;
  paymentId?: string;
  mode?: string;
  error?: Record<string, unknown>;
  brand?: string;
}) => ({
  id: o.id,
  object: 'payment_intent',
  amount: o.amount,
  currency: o.currency.toLowerCase(),
  metadata: { ...(o.paymentId ? { cashew_payment_id: o.paymentId } : {}), ...(o.mode ? { cashew_mode: o.mode } : {}) },
  last_payment_error: o.error ?? null,
  latest_charge: o.brand ? { id: 'ch_1', object: 'charge', payment_method_details: { type: 'card', card: { brand: o.brand } } } : 'ch_1',
});

/** Signs a payload exactly like Stripe does (t=…,v1=HMAC-SHA256). */
export const signPayload = (payload: string, secret: string, timestamp?: number) =>
  offline.webhooks.generateTestHeaderString({ payload, secret, ...(timestamp ? { timestamp } : {}) });
