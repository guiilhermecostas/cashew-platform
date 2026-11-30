import { PIX_ACQUIRER_PROVIDER, type GatewayName, type Mode } from '@cashew/shared';
import type { Env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import type { AcquirerStore } from '../acquirer/store.js';
import { EaglepayGateway, type EaglepayOptions } from './mbway/eaglepay.js';
import { SandboxMbwayGateway } from './mbway/simulator.js';
import type { MbwayGateway } from './mbway/types.js';
import { PixPartnerGateway, type PixPartnerOptions } from './pix/partner.js';
import { SandboxPixGateway } from './pix/simulator.js';
import type { PixGateway } from './pix/types.js';
import { SandboxGateway } from './sandbox.js';
import { StripeGateway, defaultStripeFactory, type StripeClientFactory } from './stripe.js';
import type { PaymentGateway } from './types.js';

const notConfigured = (mode: Mode) =>
  new AppError(
    'payments_unavailable',
    mode === 'live' ? 'Card payments are not enabled for live mode yet.' : 'Card payments are not available right now.',
    503,
  );

/** Where the gateway in use for a mode got its keys: the staff console (the database), the server's environment (legacy), or nowhere. */
export type GatewaySource = 'admin' | 'environment' | 'none';

type PerMode<T> = { test: T; live: T };
interface Logger {
  warn: (obj: object, msg: string) => void;
}

/**
 * Picks the gateway for a mode. For each mode the keys come, in this order, from (1) what an administrator saved in the staff console (ADR-0019),
 * (2) the server's STRIPE_* environment variables (the legacy way, kept as a fallback), (3) nothing: test then uses the built-in sandbox and live
 * answers `payments_unavailable` (503). Live NEVER falls back to the sandbox, and a test credential is never used for live (or vice versa).
 *
 * The registry stays synchronous for its many callers: the console's credentials are loaded into memory BEFORE the server listens
 * (`reload`), again right after an administrator changes them, and whenever the poll (`refresh`) sees another instance changed them (the
 * `version` column). A reload that fails keeps the gateways that were working.
 */
export class GatewayRegistry {
  private admin: PerMode<PaymentGateway | null> = { test: null, live: null };
  /** Credentials are stored but cannot be decrypted (wrong encryption key): the mode refuses payments instead of silently using other keys. */
  private unreadable: PerMode<boolean> = { test: false, live: false };
  private loaded = new Map<string, number>();
  private store: AcquirerStore | null = null;
  private log: Logger = { warn: () => undefined };
  private inFlight: Promise<void> | null = null;
  // MB WAY (ADR-0022): test mode is the built-in simulator; live is the payment partner with the credentials saved in the console (never the environment).
  private readonly mbwaySandbox: MbwayGateway = new SandboxMbwayGateway();
  private mbwayLive: MbwayGateway | null = null;
  private mbwayUnreadable = false;
  /** Tests point the partner's client at a fake server. Production never sets it. */
  mbwayOptions: EaglepayOptions = {};
  // Pix (ADR-0032): same model as MB WAY. Test mode is the built-in simulator; live is the payment partner with the credentials saved in the console.
  private readonly pixSandbox: PixGateway = new SandboxPixGateway();
  private pixLive: PixGateway | null = null;
  private pixUnreadable = false;
  /** Tests point the Pix partner's client at a fake server. Production never sets it. */
  pixOptions: PixPartnerOptions = {};

  constructor(
    /** The environment's gateways (legacy fallback). */
    private readonly env: PerMode<PaymentGateway | null>,
    private readonly sandbox: PaymentGateway = new SandboxGateway(),
    /** Builds the Stripe client of a secret key: tests inject a fake, production the real SDK. */
    readonly factory: StripeClientFactory = defaultStripeFactory,
  ) {}

  static fromEnv(env: Env, factory: StripeClientFactory = defaultStripeFactory): GatewayRegistry {
    const build = (mode: Mode) => (env.stripe[mode].secretKey ? new StripeGateway(mode, env.stripe[mode], factory) : null);
    return new GatewayRegistry({ test: build('test'), live: build('live') }, undefined, factory);
  }

  // ── what the callers use ─────────────────────────────────────────────────
  private pick(mode: Mode): PaymentGateway | null {
    if (this.unreadable[mode]) return null;
    return this.admin[mode] ?? this.env[mode];
  }

  /** The gateway new payment sessions of this mode are created with. */
  forMode(mode: Mode): PaymentGateway {
    const g = this.pick(mode);
    if (g) return g;
    if (mode === 'test' && !this.unreadable.test) return this.sandbox;
    throw notConfigured(mode);
  }

  /** The gateway an EXISTING payment was created with (it must keep using it, whatever is configured today). */
  byName(name: GatewayName, mode: Mode): PaymentGateway {
    if (name === 'sandbox') {
      if (mode !== 'test') throw notConfigured(mode);
      return this.sandbox;
    }
    const g = this.pick(mode);
    if (!g || g.name !== 'stripe') throw notConfigured(mode);
    return g;
  }

  /** Stripe gateway of a mode, for webhook verification (null when that mode has no Stripe keys). */
  stripe(mode: Mode): PaymentGateway | null {
    const g = this.pick(mode);
    return g && g.name === 'stripe' ? g : null;
  }

  // ── MB WAY ───────────────────────────────────────────────────────────────
  /** The MB WAY gateway new payments of a mode use. Test: the simulator. Live: the partner, or `payments_unavailable` (503): live NEVER falls back to the simulator. */
  mbway(mode: Mode): MbwayGateway {
    if (mode === 'test') return this.mbwaySandbox;
    if (this.mbwayLive && !this.mbwayUnreadable) return this.mbwayLive;
    throw new AppError('payments_unavailable', 'MB WAY is not enabled for live mode yet.', 503);
  }

  /** The gateway an EXISTING MB WAY charge was started with (it keeps using it whatever is configured today). */
  mbwayByName(name: 'eaglepay' | 'sandbox', mode: Mode): MbwayGateway {
    if (name === 'sandbox') {
      if (mode !== 'test') throw new AppError('payments_unavailable', 'MB WAY is not enabled for live mode yet.', 503);
      return this.mbwaySandbox;
    }
    if (mode !== 'live') throw new AppError('payments_unavailable', 'MB WAY is not available.', 503);
    return this.mbway('live');
  }

  /** The partner's gateway for webhook verification (null when no credentials are saved or they cannot be read). */
  mbwayPartner(): MbwayGateway | null {
    return this.mbwayLive && !this.mbwayUnreadable ? this.mbwayLive : null;
  }

  /** True when MB WAY credentials are stored but cannot be read. */
  isMbwayUnreadable(): boolean {
    return this.mbwayUnreadable;
  }

  // ── Pix ──────────────────────────────────────────────────────────────────
  /** The Pix gateway new charges of a mode use. Test: the simulator. Live: the partner, or `payments_unavailable` (503): live NEVER falls back to the simulator. */
  pix(mode: Mode): PixGateway {
    if (mode === 'test') return this.pixSandbox;
    if (this.pixLive && !this.pixUnreadable) return this.pixLive;
    throw new AppError('payments_unavailable', 'Pix is not enabled for live mode yet.', 503);
  }

  /** The gateway an EXISTING Pix charge was started with (it keeps using it whatever is configured today). */
  pixByName(name: 'pix' | 'sandbox', mode: Mode): PixGateway {
    if (name === 'sandbox') {
      if (mode !== 'test') throw new AppError('payments_unavailable', 'Pix is not enabled for live mode yet.', 503);
      return this.pixSandbox;
    }
    if (mode !== 'live') throw new AppError('payments_unavailable', 'Pix is not available.', 503);
    return this.pix('live');
  }

  /** The partner's Pix gateway (null when no credentials are saved or they cannot be read). */
  pixPartner(): PixGateway | null {
    return this.pixLive && !this.pixUnreadable ? this.pixLive : null;
  }

  /** True when Pix credentials are stored but cannot be read. */
  isPixUnreadable(): boolean {
    return this.pixUnreadable;
  }

  /** For the boot log: which gateway each mode uses. */
  describe(): Record<Mode, GatewayName | null> {
    return { test: this.pick('test')?.name ?? (this.unreadable.test ? null : 'sandbox'), live: this.pick('live')?.name ?? null };
  }

  /** Where each mode's keys come from (for the staff console and the boot log: never the keys). */
  sources(): Record<Mode, GatewaySource> {
    const of = (m: Mode): GatewaySource => (this.unreadable[m] || this.admin[m] ? 'admin' : this.env[m] ? 'environment' : 'none');
    return { test: of('test'), live: of('live') };
  }

  /** True when credentials are stored for the mode but cannot be read. */
  isUnreadable(mode: Mode): boolean {
    return this.unreadable[mode];
  }

  // ── the credentials saved in the console ─────────────────────────────────
  /** Connects the registry to the credential store. Nothing is loaded until `reload()`. */
  attach(store: AcquirerStore, log: Logger): void {
    this.store = store;
    this.log = log;
  }

  /** Loads the console's credentials (at boot, and right after a change). Throws when the database cannot be read: the caller decides what that means. */
  reload(): Promise<void> {
    if (!this.store) return Promise.resolve();
    // Concurrent reloads share one run; one that was asked for while another was running runs again afterwards (it may have missed a write).
    const run = (this.inFlight ?? Promise.resolve()).catch(() => undefined).then(() => this.load());
    const tracked = run.finally(() => {
      if (this.inFlight === tracked) this.inFlight = null;
    });
    this.inFlight = tracked;
    return tracked;
  }

  /** The poll: reloads only when another instance (or a console action) changed a version. A failure keeps what works and is only logged. */
  async refresh(): Promise<void> {
    if (!this.store) return;
    try {
      const now = await this.store.versions();
      const same = now.size === this.loaded.size && [...now].every(([k, v]) => this.loaded.get(k) === v);
      if (!same) await this.reload();
    } catch (e) {
      this.log.warn({ err: (e as Error)?.name }, 'acquirer credentials could not be refreshed: keeping the gateways in use');
    }
  }

  private async load(): Promise<void> {
    const store = this.store!;
    const rows = await store.all();
    const nextLoaded = new Map<string, number>();
    for (const mode of ['test', 'live'] as const) {
      const row = rows.find((r) => r.provider === 'stripe' && r.mode === mode);
      const key = `stripe:${mode}`;
      if (!row) {
        this.admin[mode] = null;
        this.unreadable[mode] = false;
        continue;
      }
      nextLoaded.set(key, Number(row.version));
      if (this.loaded.get(key) === Number(row.version) && (this.admin[mode] || this.unreadable[mode])) continue; // unchanged
      try {
        const f = store.open(row);
        const secretKey = f.secrets.secretKey;
        const publishableKey = f.publicFields.publishableKey;
        if (!secretKey || !publishableKey) throw new Error('incomplete credentials');
        this.admin[mode] = new StripeGateway(mode, { secretKey, publishableKey, webhookSecret: f.secrets.webhookSecret }, this.factory);
        this.unreadable[mode] = false;
      } catch (e) {
        // Wrong encryption key or a damaged row. Keep a gateway that was working; otherwise refuse the mode (never silently use other keys).
        this.log.warn({ mode, reason: (e as Error)?.name }, 'stored acquirer credentials could not be read');
        if (!this.admin[mode]) this.unreadable[mode] = true;
      }
    }
    // MB WAY credentials (live only: the partner has no test environment; test mode is the simulator). Clients are rebuilt only when the version changed.
    const mrow = rows.find((r) => r.provider === 'eaglepay' && r.mode === 'live');
    if (!mrow) {
      this.mbwayLive = null;
      this.mbwayUnreadable = false;
    } else {
      nextLoaded.set('eaglepay:live', Number(mrow.version));
      if (!(this.loaded.get('eaglepay:live') === Number(mrow.version) && (this.mbwayLive || this.mbwayUnreadable))) {
        try {
          const f = store.open(mrow);
          const { secretKey, publicKey } = f.secrets;
          const clientId = f.publicFields.clientId;
          if (!secretKey || !publicKey || !clientId) throw new Error('incomplete credentials');
          this.mbwayLive = new EaglepayGateway({ clientId, publicKey, secretKey }, this.mbwayOptions);
          this.mbwayUnreadable = false;
        } catch (e) {
          this.log.warn({ reason: (e as Error)?.name }, 'stored MB WAY credentials could not be read');
          if (!this.mbwayLive) this.mbwayUnreadable = true;
        }
      }
    }
    // Pix credentials (live only, like MB WAY: the partner has no test environment, test mode is the simulator).
    const prow = rows.find((r) => r.provider === PIX_ACQUIRER_PROVIDER && r.mode === 'live');
    if (!prow) {
      this.pixLive = null;
      this.pixUnreadable = false;
    } else {
      nextLoaded.set(`${PIX_ACQUIRER_PROVIDER}:live`, Number(prow.version));
      if (!(this.loaded.get(`${PIX_ACQUIRER_PROVIDER}:live`) === Number(prow.version) && (this.pixLive || this.pixUnreadable))) {
        try {
          const f = store.open(prow);
          const { authorization, storeCode } = f.secrets;
          if (!authorization || !storeCode) throw new Error('incomplete credentials');
          this.pixLive = new PixPartnerGateway({ authorization, storeCode }, this.pixOptions);
          this.pixUnreadable = false;
        } catch (e) {
          this.log.warn({ reason: (e as Error)?.name }, 'stored Pix credentials could not be read');
          if (!this.pixLive) this.pixUnreadable = true;
        }
      }
    }
    this.loaded = nextLoaded;
  }
}
