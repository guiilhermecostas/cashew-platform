import type { GatewayName, Mode } from '@cashew/shared';
import type { Env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { SandboxGateway } from './sandbox.js';
import { StripeGateway, defaultStripeFactory, type StripeClientFactory } from './stripe.js';
import type { PaymentGateway } from './types.js';

const notConfigured = (mode: Mode) =>
  new AppError(
    'payments_unavailable',
    mode === 'live' ? 'Card payments are not enabled for live mode yet.' : 'Card payments are not available right now.',
    503,
  );

/**
 * Picks the gateway for a mode. Test: Stripe test keys if configured, otherwise the built-in sandbox. Live: Stripe live keys or
 * `payments_unavailable` (503) — live NEVER falls back to the sandbox, and a test credential is never used for live (or vice versa).
 */
export class GatewayRegistry {
  constructor(
    private readonly gateways: { test: PaymentGateway | null; live: PaymentGateway | null },
    private readonly sandbox: PaymentGateway = new SandboxGateway(),
  ) {}

  static fromEnv(env: Env, factory: StripeClientFactory = defaultStripeFactory): GatewayRegistry {
    const build = (mode: Mode) => (env.stripe[mode].secretKey ? new StripeGateway(mode, env.stripe[mode], factory) : null);
    return new GatewayRegistry({ test: build('test'), live: build('live') });
  }

  /** The gateway new payment sessions of this mode are created with. */
  forMode(mode: Mode): PaymentGateway {
    const g = this.gateways[mode];
    if (g) return g;
    if (mode === 'test') return this.sandbox;
    throw notConfigured(mode);
  }

  /** The gateway an EXISTING payment was created with (it must keep using it, whatever is configured today). */
  byName(name: GatewayName, mode: Mode): PaymentGateway {
    if (name === 'sandbox') {
      if (mode !== 'test') throw notConfigured(mode);
      return this.sandbox;
    }
    const g = this.gateways[mode];
    if (!g || g.name !== 'stripe') throw notConfigured(mode);
    return g;
  }

  /** Stripe gateway of a mode, for webhook verification (null when that mode has no Stripe keys). */
  stripe(mode: Mode): PaymentGateway | null {
    const g = this.gateways[mode];
    return g && g.name === 'stripe' ? g : null;
  }

  /** For the boot log: which gateway each mode uses. */
  describe(): Record<Mode, GatewayName | null> {
    return { test: this.gateways.test?.name ?? 'sandbox', live: this.gateways.live?.name ?? null };
  }
}
