import type { Ctx } from '../../lib/context.js';
import { randomBytes } from 'node:crypto';
import { SALE_ID_PREFIX } from '@cashew/shared';
import { newSaleId } from '../../lib/ids.js';
import type { PayoutDto, WebhookEventName, WebhookPaymentObject, WebhookPayoutObject, WebhookRefundObject } from '@cashew/shared';

/**
 * SAMPLES of the real events, for "Send test event" (ADR-0027): the same shape, field by field, as the event that will really be sent, so a merchant can
 * check that their code reads, verifies and answers it. They describe nothing that happened: every identifier carries the word `sample`, the
 * description and the metadata say so, the envelope carries `"simulated": true`, and they exist only for TEST-MODE endpoints (see the route), so a
 * live endpoint can never be handed a "payment" that someone might fulfil.
 */
const DAY_MS = 86_400_000;
const sampleId = (prefix: string) => `${prefix}_sample${randomBytes(9).toString('base64url')}`;
/** A sale id in the shape real ones have (`cashew_id_` + 15 letters and digits), marked `sample` like every other identifier here. */
const sampleSaleId = () => `${SALE_ID_PREFIX}sample${newSaleId().slice(-9)}`;

export type SampleObject = WebhookPaymentObject | WebhookRefundObject | WebhookPayoutObject;

export function sampleObject(ctx: Ctx, type: WebhookEventName, now: Date = new Date()): SampleObject {
  const created = now.toISOString();
  const payment = (status: 'succeeded' | 'failed', failureCode: string | null): WebhookPaymentObject => {
    const id = sampleSaleId();
    return {
      id,
      object: 'payment_session',
      mode: 'test',
      amount: 2_500,
      currency: 'USD',
      status,
      description: 'Sample payment from Cash.ew (a test event: nothing was charged)',
      customerEmail: 'customer@example.com',
      metadata: { sample: 'true', orderId: 'sample_1001' },
      checkoutUrl: `${ctx.env.origins[0]}/pay/${id}`,
      expiresAt: new Date(now.getTime() + DAY_MS).toISOString(),
      createdAt: created,
      failureCode,
    };
  };
  switch (type) {
    case 'payment.succeeded':
      return payment('succeeded', null);
    case 'payment.failed':
      return payment('failed', 'card_declined');
    case 'payment.refunded':
      return {
        id: sampleId('ref'),
        object: 'refund',
        paymentId: sampleSaleId(),
        amount: 1_000,
        currency: 'USD',
        status: 'succeeded',
        totalRefunded: 1_000,
        fullyRefunded: false,
        createdAt: created,
      };
    case 'payout.paid':
    case 'payout.failed': {
      const paid = type === 'payout.paid';
      const payout: PayoutDto = {
        id: sampleId('po'),
        mode: 'test',
        currency: 'USD',
        amount: 10_000,
        status: paid ? 'paid' : 'failed',
        destination: 'Tron (TRC20) · TSample…0000',
        network: 'tron',
        fee: 500,
        usdtAmount: 9_500,
        exchangeRate: null,
        txHash: paid ? sampleId('tx') : null,
        createdAt: created,
        failureReason: paid ? null : 'Sample failure (a test event: no withdrawal was made)',
      };
      return { object: 'payout', ...payout };
    }
  }
}
