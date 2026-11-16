import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { normalizeEvent } from '../src/modules/gateway/stripe.js';
import { balancesFor } from '../src/modules/payments/ledger.js';
import { ApiClient, STRIPE_ENV, approvedUser, createApiKey, makeApp, mailsTo, type TestCtx } from './helpers.js';
import { FakeStripe, paymentIntent, signPayload, stripeEvent } from './fake-stripe.js';

/** Chargebacks that arrive from the payment provider's webhook (ADR-0029): opened, decided, deduplicated, and never trusted blindly. */
let t: TestCtx;
beforeAll(async () => {
  t = await makeApp({ ...STRIPE_ENV }, { stripe: new FakeStripe() });
});
afterAll(async () => {
  await t.app.close();
});

const SECRET = STRIPE_ENV.STRIPE_TEST_WEBHOOK_SECRET;
const post = async (event: object, secret: string = SECRET) => {
  const payload = JSON.stringify(event);
  const r = await t.app.inject({
    method: 'POST',
    url: '/webhooks/stripe/test',
    headers: { 'content-type': 'application/json', 'stripe-signature': signPayload(payload, secret) },
    payload,
  });
  return r.statusCode;
};

async function paid(amount = 10_000) {
  const u = await approvedUser(t);
  const api = new ApiClient(t.app, await createApiKey(u.c, 'test'));
  const r = await api.post('/v1/payment-sessions', { amount, currency: 'usd' });
  const id = r.body.id as string;
  const ref = (await t.db.one<{ provider_ref: string }>('SELECT provider_ref FROM checkout_sessions WHERE id = ?', id))!.provider_ref;
  expect(
    await post(stripeEvent('payment_intent.succeeded', paymentIntent({ id: ref, amount, currency: 'usd', paymentId: id, mode: 'test' }))),
  ).toBe(200);
  return { u, id, ref, accountId: u.session.account.id as string };
}
type P = Awaited<ReturnType<typeof paid>>;
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;
const uniq = () => `dp_${RUN}${++seq}`;
const dispute = (
  p: Pick<P, 'ref'>,
  o: { id?: string; amount?: number; reason?: string; currency?: string; status?: string; evt?: string; type?: 'created' | 'closed' } = {},
) =>
  stripeEvent(
    `charge.dispute.${o.type ?? 'created'}`,
    {
      id: o.id ?? 'dp_default',
      object: 'dispute',
      amount: o.amount ?? 10_000,
      currency: o.currency ?? 'usd',
      payment_intent: p.ref,
      reason: o.reason ?? 'fraudulent',
      status: o.status ?? (o.type === 'closed' ? 'lost' : 'needs_response'),
    },
    o.evt,
  );
const chargebacks = (accountId: string) => t.db.all<Record<string, any>>('SELECT * FROM chargebacks WHERE account_id = ?', accountId); // eslint-disable-line @typescript-eslint/no-explicit-any
const available = async (accountId: string) =>
  (await balancesFor(t.db, accountId, 'test', new Date(Date.now() + 3_600_000))).find((b) => b.currency === 'USD')!.available;
const audits = (type: string, accountId: string) =>
  t.db.all<{ meta: string | null }>('SELECT meta FROM audit_log WHERE type = ? AND account_id = ?', type, accountId);

describe("normalising the provider's dispute events", () => {
  it("a dispute opening becomes dispute_opened with the payment, amount, neutral reason and the dispute id; the provider's word for a reason is mapped", () => {
    const ev = normalizeEvent(
      dispute({ ref: 'pi_x' }, { reason: 'product_not_received', amount: 4_321, evt: 'evt_1' }) as unknown as Stripe.Event,
    );
    expect(ev).toMatchObject({
      id: 'evt_1',
      type: 'dispute_opened',
      providerRef: 'pi_x',
      amount: 4_321,
      currency: 'USD',
      disputeId: 'dp_default',
      disputeReason: 'product_not_received',
      disputeOutcome: null,
    });
    for (const [given, expected] of [
      ['fraudulent', 'fraudulent'],
      ['unrecognized', 'unrecognized'],
      ['duplicate', 'duplicate'],
      ['credit_not_processed', 'credit_not_processed'],
      ['subscription_canceled', 'subscription_canceled'],
      ['product_unacceptable', 'product_unacceptable'],
      ['bank_cannot_process', 'general'], // anything the vocabulary does not know is "general": the merchant must answer all the same
      ['<script>', 'general'],
    ])
      expect(normalizeEvent(dispute({ ref: 'pi_x' }, { reason: given }) as unknown as Stripe.Event).disputeReason).toBe(expected);
  });

  it('a dispute closing is a decision only when it was won or lost; a warning or a refund changes nothing', () => {
    const won = normalizeEvent(dispute({ ref: 'pi_x' }, { type: 'closed', status: 'won' }) as unknown as Stripe.Event);
    expect(won).toMatchObject({ type: 'dispute_closed', disputeOutcome: 'won', disputeId: 'dp_default' });
    expect(normalizeEvent(dispute({ ref: 'pi_x' }, { type: 'closed', status: 'lost' }) as unknown as Stripe.Event).disputeOutcome).toBe(
      'lost',
    );
    for (const status of ['warning_closed', 'charge_refunded', 'under_review', 'needs_response'])
      expect(normalizeEvent(dispute({ ref: 'pi_x' }, { type: 'closed', status }) as unknown as Stripe.Event).type).toBe('ignored');
  });

  it('every other event keeps its shape and carries no dispute fields', () => {
    const ev = normalizeEvent(
      stripeEvent('payment_intent.succeeded', paymentIntent({ id: 'pi_1', amount: 5, currency: 'usd' })) as unknown as Stripe.Event,
    );
    expect(ev).toMatchObject({ type: 'payment_succeeded', disputeId: null, disputeReason: null, disputeOutcome: null });
  });
});

describe('a dispute that arrives from the provider', () => {
  it('opens a chargeback for the payment: its reason, the disputed amount (it can be less than the payment), the debit, the deadline, the notice and the e-mail', async () => {
    const p = await paid(10_000);
    const before = await available(p.accountId);
    const dpId = uniq();
    expect(await post(dispute(p, { id: dpId, amount: 6_000, reason: 'product_not_received' }))).toBe(200);
    const [cb] = await chargebacks(p.accountId);
    expect(cb).toMatchObject({
      payment_id: p.id,
      mode: 'test',
      currency: 'USD',
      amount: 6_000,
      reason: 'product_not_received',
      source: 'provider',
      provider: 'stripe',
      provider_ref: dpId,
      status: 'needs_response',
    });
    expect(Date.parse(cb!.respond_by) - Date.parse(cb!.opened_at)).toBe(7 * 86_400_000);
    expect(await available(p.accountId)).toBe(before - 6_000);
    expect((await mailsTo(t, p.u.email)).some((m) => /disputed/.test(m.subject))).toBe(true);
    expect(JSON.parse((await audits('chargeback.opened', p.accountId))[0]!.meta!)).toMatchObject({ source: 'provider', amount: 6_000 });
  });

  it('is idempotent: the same event, the same dispute under another event id, and a second dispute for the same payment never debit twice', async () => {
    const p = await paid();
    const id = uniq();
    const first = dispute(p, { id, evt: 'evt_same' });
    expect(await post(first)).toBe(200);
    const after = await available(p.accountId);
    expect(await post(first)).toBe(200); // delivered twice
    expect(await post(dispute(p, { id, evt: 'evt_other' }))).toBe(200); // same dispute id, a new event
    expect(await post(dispute(p, { id: uniq(), evt: 'evt_third' }))).toBe(200); // another dispute id on a payment that already has one
    expect(await chargebacks(p.accountId)).toHaveLength(1);
    expect(await available(p.accountId)).toBe(after);
  });

  it('is not trusted blindly: an amount above the payment, another currency, an unknown payment and a payment that was never charged change nothing (the first two are flagged for staff)', async () => {
    const p = await paid(10_000);
    expect(await post(dispute(p, { amount: 10_001, id: 'dp_big_' + RUN }))).toBe(200);
    expect(await post(dispute(p, { currency: 'eur', id: 'dp_eur_' + RUN }))).toBe(200);
    expect(await post(dispute({ ref: 'pi_not_ours' }, { id: 'dp_x_' + RUN }))).toBe(200);
    // a session that exists but was never paid
    const api = new ApiClient(t.app, await createApiKey(p.u.c, 'test'));
    const s = await api.post('/v1/payment-sessions', { amount: 5_000, currency: 'usd' });
    const ref = (await t.db.one<{ provider_ref: string }>('SELECT provider_ref FROM checkout_sessions WHERE id = ?', s.body.id))!
      .provider_ref;
    expect(await post(dispute({ ref }, { id: 'dp_unpaid_' + RUN }))).toBe(200);
    expect(await chargebacks(p.accountId)).toHaveLength(0);
    expect((await audits('payment.mismatch', p.accountId)).length).toBeGreaterThanOrEqual(2);
  });

  it('a bad signature is refused like any webhook, and nothing is recorded', async () => {
    const p = await paid();
    expect(await post(dispute(p), 'whsec_wrong')).toBe(400);
    expect(await chargebacks(p.accountId)).toHaveLength(0);
  });
});

describe('the provider decides', () => {
  it('WON: the chargeback is won and the money is credited back; LOST: it stays debited; either way once', async () => {
    const a = await paid();
    await post(dispute(a, { id: 'dp_a_' + RUN }));
    const debited = await available(a.accountId);
    expect(await post(dispute(a, { id: 'dp_a_' + RUN, type: 'closed', status: 'won' }))).toBe(200);
    expect((await chargebacks(a.accountId))[0]).toMatchObject({ status: 'won', resolved_by: null });
    expect(await available(a.accountId)).toBe(debited + 10_000);
    expect(await post(dispute(a, { id: 'dp_a_' + RUN, type: 'closed', status: 'lost' }))).toBe(200); // a second decision changes nothing
    expect((await chargebacks(a.accountId))[0]!.status).toBe('won');
    expect(await available(a.accountId)).toBe(debited + 10_000);
    expect((await mailsTo(t, a.u.email)).some((m) => /Chargeback won/.test(m.subject))).toBe(true);

    const b = await paid();
    await post(dispute(b, { id: 'dp_b_' + RUN }));
    const debitedB = await available(b.accountId);
    await post(dispute(b, { id: 'dp_b_' + RUN, type: 'closed', status: 'lost' }));
    expect((await chargebacks(b.accountId))[0]!.status).toBe('lost');
    expect(await available(b.accountId)).toBe(debitedB);
    expect(JSON.parse((await audits('chargeback.lost', b.accountId))[0]!.meta!)).toMatchObject({ via: 'provider' });
  });

  it('a decision for a dispute we do not know, or one that is not a win or a loss, changes nothing; it also works after the merchant answered', async () => {
    const p = await paid();
    expect(await post(dispute(p, { id: 'dp_unknown_' + RUN, type: 'closed', status: 'won' }))).toBe(200);
    await post(dispute(p, { id: 'dp_c_' + RUN }));
    expect(await post(dispute(p, { id: 'dp_c_' + RUN, type: 'closed', status: 'warning_closed' }))).toBe(200);
    expect((await chargebacks(p.accountId))[0]!.status).toBe('needs_response');
    // the merchant answers (through the API), then the provider decides
    const id = (await chargebacks(p.accountId))[0]!.id as string;
    expect(
      (
        await p.u.c.post(`/api/chargebacks/${id}/respond`, {
          kind: 'contest',
          text: 'Delivered and signed for on the 3rd; the customer confirmed it.',
        })
      ).status,
    ).toBe(200);
    expect((await chargebacks(p.accountId))[0]!.status).toBe('under_review');
    await post(dispute(p, { id: 'dp_c_' + RUN, type: 'closed', status: 'won' }));
    expect((await chargebacks(p.accountId))[0]!.status).toBe('won');
  });
});
