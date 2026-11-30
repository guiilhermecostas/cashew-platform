import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import {
  PIX_SIMULATED_EXPIRY_SECONDS,
  PIX_SIMULATED_MED_SECONDS,
  PIX_SIMULATED_PAY_SECONDS,
  PIX_SIMULATED_REFUND_SECONDS,
  pixScenarioFor,
} from '@cashew/shared';
import { GatewayError } from '../types.js';
import type { PixChargeCreated, PixChargeInput, PixGateway, PixLookup, PixLookupContext } from './types.js';

/**
 * The Pix simulator of TEST mode: no call to the payment partner, no bank, no money. What happens is decided by the payer's CPF/CNPJ (the table
 * `PIX_TEST_DOCUMENTS` in @cashew/shared, which the documentation shows) and by the time that has passed since the code was generated, so a merchant can
 * test a complete integration: the pending state, the payment, an expired code, the MED, a refund and an outage. It keeps no state of its own (the answer
 * is computed from the charge's own row), and it never runs in live mode: live never falls back to it.
 * The code it hands out is plainly a TEST code: it is not a valid Pix code and no bank app can pay it.
 */
export class SandboxPixGateway implements PixGateway {
  readonly name = 'sandbox' as const;

  async createCharge(input: PixChargeInput): Promise<PixChargeCreated> {
    const scenario = pixScenarioFor(input.customer.taxId);
    if (scenario === 'unavailable') throw new GatewayError('unavailable', 'Pix is unavailable', 'sandbox:unavailable');
    const ref = randomBytes(12).toString('base64url');
    const copyPaste = `CASHEW-TEST-PIX-NOT-PAYABLE-${ref}`;
    return {
      providerRef: `sbx_pix_${ref}`,
      copyPaste,
      qrImage: await QRCode.toDataURL(copyPaste, { margin: 1, width: 240, errorCorrectionLevel: 'M' }),
      expiresAt: new Date(input.now.getTime() + PIX_SIMULATED_EXPIRY_SECONDS * 1000).toISOString(),
      scenario,
    };
  }

  async lookup(_providerRef: string, ctx: PixLookupContext): Promise<PixLookup> {
    const at = ctx.now.getTime();
    const sinceCreated = (at - Date.parse(ctx.createdAt)) / 1000;
    switch (ctx.status) {
      case 'pending':
        if (ctx.scenario === 'expired')
          return at >= Date.parse(ctx.expiresAt) ? { state: 'expired', reason: 'pix_expired' } : { state: 'awaiting' };
        return sinceCreated >= PIX_SIMULATED_PAY_SECONDS ? { state: 'paid', paidAmount: ctx.amount } : { state: 'awaiting' };
      case 'paid':
        if (ctx.scenario === 'med' && sinceCreated >= PIX_SIMULATED_MED_SECONDS) return { state: 'med' };
        return { state: 'paid', paidAmount: ctx.amount };
      case 'refund_requested': {
        const asked = ctx.refundRequestedAt ? Date.parse(ctx.refundRequestedAt) : at;
        return (at - asked) / 1000 >= PIX_SIMULATED_REFUND_SECONDS ? { state: 'refunded' } : { state: 'refund_requested' };
      }
      case 'refunded':
        return { state: 'refunded' };
      case 'med':
        return { state: 'med' };
      case 'expired':
        return { state: 'expired', reason: 'pix_expired' };
    }
  }

  async refund(_providerRef: string, ctx?: Pick<PixLookupContext, 'status'>): Promise<'requested' | 'not_allowed'> {
    return !ctx || ctx.status === 'paid' ? 'requested' : 'not_allowed';
  }
}
