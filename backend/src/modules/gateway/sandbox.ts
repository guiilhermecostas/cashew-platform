import { randomBytes } from 'node:crypto';
import type { GatewayName } from '@cashew/shared';
import {
  GatewayError,
  type CreateIntentInput,
  type GatewayEvent,
  type GatewayIntent,
  type GatewayRefund,
  type PaymentGateway,
} from './types.js';

/**
 * Built-in gateway used by test mode when no Stripe test key is configured: no network, no webhooks. The hosted checkout page
 * drives the outcome through POST /api/checkout/:id/sandbox-confirm (see SANDBOX_SCENARIOS). It can never run in live mode.
 */
export class SandboxGateway implements PaymentGateway {
  readonly name: GatewayName = 'sandbox';
  readonly mode = 'test' as const;
  readonly publishableKey = 'sandbox';
  readonly webhookConfigured = false;

  async createIntent(_input: CreateIntentInput): Promise<GatewayIntent> {
    const providerRef = `sbx_${randomBytes(12).toString('base64url')}`;
    return { providerRef, clientSecret: this.secretFor(providerRef) };
  }
  async retrieveClientSecret(providerRef: string): Promise<string> {
    return this.secretFor(providerRef);
  }
  async cancel(_providerRef: string): Promise<'canceled' | 'already_succeeded'> {
    return 'canceled';
  }
  async refund(input: { amount: number }): Promise<GatewayRefund> {
    return { id: `sbx_re_${randomBytes(9).toString('base64url')}`, amount: input.amount, status: 'succeeded' };
  }
  verifyWebhook(_rawBody: Buffer, _signature: string | undefined): GatewayEvent {
    throw new GatewayError('rejected', 'The sandbox gateway has no webhooks');
  }
  private secretFor(providerRef: string) {
    return `${providerRef}_secret_sandbox`;
  }
}
