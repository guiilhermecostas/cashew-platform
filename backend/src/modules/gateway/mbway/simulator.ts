import { randomBytes } from 'node:crypto';
import {
  MBWAY_SIMULATED_DELAY_SECONDS,
  MBWAY_SIMULATED_EXPIRY_SECONDS,
  MBWAY_VAT_RATE_BPS,
  mbwayScenarioFor,
  mbwayVat,
} from '@cashew/shared';
import { GatewayError } from '../types.js';
import type { MbwayChargeCreated, MbwayChargeInput, MbwayGateway, MbwayLookup, MbwayLookupContext, MbwayWebhookTrigger } from './types.js';

/**
 * The MB WAY simulator of TEST mode: no call to the payment partner, no real phone, no money. What happens is decided by the customer's phone number
 * (the table `MBWAY_TEST_NUMBERS` in @cashew/shared, which the documentation shows) and by the time that has passed since the request, so a
 * merchant can test a complete integration: the pending state, the approval, a decline, a timeout, a bank rejection and an outage.
 * It never runs in live mode, and live never falls back to it.
 */
export class SandboxMbwayGateway implements MbwayGateway {
  readonly name = 'sandbox' as const;
  readonly webhookConfigured = false;

  async createCharge(input: MbwayChargeInput): Promise<MbwayChargeCreated> {
    const scenario = mbwayScenarioFor(input.customer.phone);
    if (scenario === 'unavailable') throw new GatewayError('unavailable', 'MB WAY is unavailable', 'sandbox:unavailable');
    const { vat, total } = mbwayVat(input.amount);
    return {
      providerRef: `sbx_mbw_${randomBytes(12).toString('base64url')}`,
      vatRateBps: MBWAY_VAT_RATE_BPS,
      vatAmount: vat,
      totalAmount: total,
      expiresAt: new Date(input.now.getTime() + MBWAY_SIMULATED_EXPIRY_SECONDS * 1000).toISOString(),
      scenario,
    };
  }

  async lookup(_providerRef: string, ctx: MbwayLookupContext): Promise<MbwayLookup> {
    const elapsed = (ctx.now.getTime() - Date.parse(ctx.createdAt)) / 1000;
    switch (ctx.scenario) {
      case 'declined':
        return elapsed >= MBWAY_SIMULATED_DELAY_SECONDS.declined
          ? { state: 'failed', failureCode: 'mbway_declined' }
          : { state: 'awaiting' };
      case 'rejected':
        return elapsed >= MBWAY_SIMULATED_DELAY_SECONDS.rejected
          ? { state: 'failed', failureCode: 'mbway_rejected' }
          : { state: 'awaiting' };
      case 'expired':
        return ctx.now.getTime() >= Date.parse(ctx.expiresAt) ? { state: 'expired' } : { state: 'awaiting' };
      default:
        return elapsed >= MBWAY_SIMULATED_DELAY_SECONDS.approved
          ? { state: 'paid', grossAmount: ctx.amount, transactionId: null }
          : { state: 'awaiting' };
    }
  }

  verifyWebhook(): MbwayWebhookTrigger {
    throw new GatewayError('rejected', 'The MB WAY simulator has no webhooks');
  }
}
