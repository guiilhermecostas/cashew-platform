import { z } from 'zod';
import { IsoDate } from './common.js';
import { ModeSchema, type Mode } from './enums.js';
import { totpCodeSchema } from './validators.js';

/**
 * Acquirer settings of the staff console (ADR-0019): the keys of the payment provider are entered by an administrator, verified with the provider,
 * stored encrypted and used by the platform instead of the server's environment. Staff-only: nothing here is ever shown to a merchant.
 *
 * The provider list is a constant on purpose: adding a provider (the next one will be MB WAY) means adding its entry here, its key rules below and
 * its gateway on the server, and the console page lists providers generically.
 */
export const ACQUIRER_PROVIDERS = ['stripe'] as const;
export const AcquirerProviderSchema = z.enum(ACQUIRER_PROVIDERS);
export type AcquirerProvider = z.infer<typeof AcquirerProviderSchema>;
export const ACQUIRER_LABEL: Record<AcquirerProvider, string> = { stripe: 'Stripe' };

/** Where the keys in use come from. `environment` = the server's STRIPE_* variables (the legacy way, kept as a fallback). */
export const ACQUIRER_SOURCES = ['admin', 'environment', 'none'] as const;
export const AcquirerSourceSchema = z.enum(ACQUIRER_SOURCES);
export type AcquirerSource = z.infer<typeof AcquirerSourceSchema>;

/** The word an administrator types to confirm a change of LIVE keys (live keys move real money). */
export const ACQUIRER_LIVE_CONFIRMATION = 'LIVE';

// ── key formats (the same rules in the console, the API and the tests) ───────
const MAX_KEY = 250;
/** A secret key (`sk_`) or a restricted key (`rk_`) of the mode, then the key body (letters and digits only). */
export const stripeSecretKeyPattern = (mode: Mode) => new RegExp(`^(?:sk|rk)_${mode}_[A-Za-z0-9]{16,${MAX_KEY}}$`);
export const stripePublishableKeyPattern = (mode: Mode) => new RegExp(`^pk_${mode}_[A-Za-z0-9]{16,${MAX_KEY}}$`);
/** A webhook signing secret (`whsec_`) is not tied to a mode by its prefix. */
export const STRIPE_WEBHOOK_SECRET_PATTERN = new RegExp(`^whsec_[A-Za-z0-9+/=_-]{16,${MAX_KEY}}$`);

/** Template words, or a key with too few different characters: something that was obviously never replaced. */
export const looksLikePlaceholderKey = (v: string): boolean =>
  /change[-_ ]?me|replace[-_ ]?me|placeholder|example|your[-_ ]|xxxxxxxx|\.\.\./i.test(v) || new Set(v).size < 10;

export interface StripeKeyInput {
  secretKey: string;
  publishableKey: string;
  /** Optional when replacing keys of the same Stripe account (the stored one is kept). */
  webhookSecret?: string | undefined;
}

/**
 * What is wrong with the keys of a mode, per field (empty = well formed). A test key never fits live and the other way round. The messages never
 * contain the value: a secret must not travel into an error, a log or a screenshot.
 */
export function stripeKeyProblems(mode: Mode, k: StripeKeyInput): Record<string, string> {
  const other: Mode = mode === 'live' ? 'test' : 'live';
  const out: Record<string, string> = {};
  const check = (field: string, value: string | undefined, pattern: RegExp, what: string, prefix: string, optional = false) => {
    if (value === undefined || value === '') {
      if (!optional) out[field] = `Enter the ${what}`;
      return;
    }
    if (stripeSecretKeyPattern(other).test(value) || stripePublishableKeyPattern(other).test(value))
      out[field] = `This is a ${other} key. ${mode === 'live' ? 'Live' : 'Test'} mode needs a ${mode} key`;
    else if (!pattern.test(value)) out[field] = `Not a valid ${what} (starts with ${prefix})`;
    else if (looksLikePlaceholderKey(value)) out[field] = `This looks like a placeholder, not a real ${what}`;
  };
  check('secretKey', k.secretKey, stripeSecretKeyPattern(mode), 'secret key', `sk_${mode}_ or rk_${mode}_`);
  check('publishableKey', k.publishableKey, stripePublishableKeyPattern(mode), 'publishable key', `pk_${mode}_`);
  check('webhookSecret', k.webhookSecret, STRIPE_WEBHOOK_SECRET_PATTERN, 'webhook signing secret', 'whsec_', true);
  return out;
}

/** What the console shows instead of a secret: its prefix and its last 4 characters. */
export const maskSecret = (v: string): string => {
  const head = /^(?:sk|rk|pk)_(?:test|live)_|^whsec_/.exec(v)?.[0] ?? '';
  return `${head}…${v.slice(-4)}`;
};

// ── status (GET /api/admin/acquirer) ────────────────────────────────────────
export const AcquirerModeStatusSchema = z.object({
  mode: ModeSchema,
  source: AcquirerSourceSchema,
  configured: z.boolean(),
  /** `unreadable` = credentials are stored but cannot be decrypted (the encryption key changed): payments of this mode are refused until they are entered again. */
  state: z.enum(['ok', 'unreadable']),
  /** e.g. `sk_live_…a1b2`. The secret itself is never sent. */
  secretKeyHint: z.string().nullable(),
  /** The publishable key is public by design (it is sent to every customer's browser at checkout). */
  publishableKey: z.string().nullable(),
  webhookSecretHint: z.string().nullable(),
  /** The account id the provider reported when the keys were verified (e.g. `acct_…`). */
  providerAccount: z.string().nullable(),
  verifiedAt: IsoDate.nullable(),
  updatedAt: IsoDate.nullable(),
  /** The name of the administrator who saved them. */
  updatedBy: z.string().nullable(),
  /** The address to register as a webhook endpoint in the provider's dashboard. */
  webhookUrl: z.string(),
});
export type AcquirerModeStatusDto = z.infer<typeof AcquirerModeStatusSchema>;
export const AcquirerStatusSchema = z.object({
  providers: z.array(z.object({ provider: AcquirerProviderSchema, label: z.string(), modes: z.array(AcquirerModeStatusSchema) })),
});
export type AcquirerStatusDto = z.infer<typeof AcquirerStatusSchema>;

// ── changing the keys ───────────────────────────────────────────────────────
const keyText = z.string().trim().max(300);
const confirmation = z.string().trim().max(10).optional();

/**
 * `PUT /api/admin/acquirer/stripe/:mode` and `POST …/verify`. The administrator's authenticator code (fresh, single use) travels in the body:
 * the keys are only accepted with it. `confirm` is required for LIVE (the word {@link ACQUIRER_LIVE_CONFIRMATION}).
 */
export const AcquirerKeysRequestSchema = z
  .object({
    secretKey: keyText,
    publishableKey: keyText,
    webhookSecret: keyText.optional(),
    totpCode: totpCodeSchema,
    confirm: confirmation,
  })
  .strict();
export type AcquirerKeysRequest = z.infer<typeof AcquirerKeysRequestSchema>;

/** `DELETE /api/admin/acquirer/stripe/:mode`. */
export const AcquirerRemoveRequestSchema = z.object({ totpCode: totpCodeSchema, confirm: confirmation }).strict();
export type AcquirerRemoveRequest = z.infer<typeof AcquirerRemoveRequestSchema>;

/** What the provider said about the keys: shown after saving (or verifying) so the administrator can check it is the right account. */
export const AcquirerVerificationSchema = z.object({
  mode: ModeSchema,
  providerAccount: z.string().nullable(),
  /** The provider's own opinion of the mode of the secret key: it must match the mode being configured. */
  livemode: z.boolean(),
});
export type AcquirerVerificationDto = z.infer<typeof AcquirerVerificationSchema>;
export const AcquirerSaveResultSchema = z.object({
  status: AcquirerModeStatusSchema,
  verification: AcquirerVerificationSchema,
  /** `false` for a verify-only call: nothing was saved. */
  saved: z.boolean(),
});
export type AcquirerSaveResultDto = z.infer<typeof AcquirerSaveResultSchema>;

// ── MB WAY credentials (ADR-0022) ────────────────────────────────────────────
/**
 * MB WAY is paid through a payment partner that has NO test environment: test mode is Cash.ew's built-in simulator, and only LIVE credentials exist.
 * They are entered here, checked with the partner, stored encrypted and read from the database (never from the environment). Staff-only: no merchant ever sees
 * the partner's name.
 */
export const MBWAY_ACQUIRER_PROVIDER = 'eaglepay';
export const MBWAY_ACQUIRER_LABEL = 'EaglePay · MB WAY';

const MBWAY_TOKEN = /^[A-Za-z0-9._~+/=:-]{8,200}$/;
/** What is wrong with MB WAY credentials, per field (empty = well formed). Messages never contain the value. */
export function mbwayKeyProblems(k: { clientId: string; publicKey: string; secretKey: string }): Record<string, string> {
  const out: Record<string, string> = {};
  const check = (field: string, value: string, what: string) => {
    if (!value) out[field] = `Enter the ${what}`;
    else if (!MBWAY_TOKEN.test(value)) out[field] = `Not a valid ${what} (8 to 200 letters, digits or . _ ~ + / = : -)`;
    else if (looksLikePlaceholderKey(value)) out[field] = `This looks like a placeholder, not a real ${what}`;
  };
  check('clientId', k.clientId, 'Client ID');
  check('publicKey', k.publicKey, 'public key');
  check('secretKey', k.secretKey, 'secret key');
  if (!out.publicKey && !out.secretKey && k.publicKey === k.secretKey) out.secretKey = 'The secret key must differ from the public key';
  return out;
}

/** `abc…wxyz`: the first 3 and the last 4 characters. */
export const maskToken = (v: string): string => `${v.slice(0, 3)}…${v.slice(-4)}`;

export const MbwayAcquirerStatusSchema = z.object({
  source: z.enum(['admin', 'none']),
  configured: z.boolean(),
  /** `unreadable` = stored but cannot be decrypted (the encryption key changed): live MB WAY is refused until the credentials are entered again. */
  state: z.enum(['ok', 'unreadable']),
  /** The Client ID is an identifier, not a secret. */
  clientId: z.string().nullable(),
  publicKeyHint: z.string().nullable(),
  secretKeyHint: z.string().nullable(),
  verifiedAt: IsoDate.nullable(),
  updatedAt: IsoDate.nullable(),
  updatedBy: z.string().nullable(),
  /** The address to register in the partner's dashboard (Integrations > Webhooks). */
  webhookUrl: z.string(),
});
export type MbwayAcquirerStatusDto = z.infer<typeof MbwayAcquirerStatusSchema>;

/** `PUT /api/admin/acquirer/mbway` and `POST …/verify`: all three values, a fresh authenticator code, and the word LIVE. */
export const MbwayAcquirerKeysRequestSchema = z
  .object({ clientId: keyText, publicKey: keyText, secretKey: keyText, totpCode: totpCodeSchema, confirm: confirmation })
  .strict();
export type MbwayAcquirerKeysRequest = z.infer<typeof MbwayAcquirerKeysRequestSchema>;
/** `DELETE /api/admin/acquirer/mbway`. */
export const MbwayAcquirerRemoveRequestSchema = AcquirerRemoveRequestSchema;

export const MbwayAcquirerSaveResultSchema = z.object({
  status: MbwayAcquirerStatusSchema,
  /** `false` for a verify-only call: nothing was saved. */
  saved: z.boolean(),
});
export type MbwayAcquirerSaveResultDto = z.infer<typeof MbwayAcquirerSaveResultSchema>;

// ── Pix credentials (ADR-0032) ───────────────────────────────────────────────
/**
 * Pix (Brazil, BRL) is paid through a payment partner that has NO test environment: test mode is Cash.ew's built-in simulator, and only LIVE credentials exist.
 * They are entered here, checked with the partner, stored encrypted and read from the database (never from the environment). The provider key is the neutral
 * `pix`: the partner's name is not written anywhere in the platform. Staff-only.
 * Two values: the platform credential (`Authorization` header) and the store code (`Store-Code` header). Nothing is registered at the partner for webhooks:
 * the address that reports a charge is generated per charge.
 */
export const PIX_ACQUIRER_PROVIDER = 'pix';
export const PIX_ACQUIRER_LABEL = 'Pix · Brazil';

/** Printable ASCII only (it travels in an HTTP header), no more than one inner space (a scheme word and a token), 8 to 300 characters. */
const PIX_CREDENTIAL = /^[\x21-\x7e]+(?: [\x21-\x7e]+)?$/;
/** What is wrong with Pix credentials, per field (empty = well formed). Messages never contain the value. */
export function pixKeyProblems(k: { authorization: string; storeCode: string }): Record<string, string> {
  const out: Record<string, string> = {};
  const check = (field: string, value: string, what: string) => {
    if (!value) out[field] = `Enter the ${what}`;
    else if (value.length < 8 || value.length > 300 || !PIX_CREDENTIAL.test(value))
      out[field] = `Not a valid ${what} (8 to 300 visible characters, no line breaks)`;
    else if (looksLikePlaceholderKey(value)) out[field] = `This looks like a placeholder, not a real ${what}`;
  };
  check('authorization', k.authorization, 'authorization key');
  check('storeCode', k.storeCode, 'store code');
  if (!out.authorization && !out.storeCode && k.authorization === k.storeCode)
    out.storeCode = 'The store code must differ from the authorization key';
  return out;
}

export const PixAcquirerStatusSchema = z.object({
  source: z.enum(['admin', 'none']),
  configured: z.boolean(),
  /** `unreadable` = stored but cannot be decrypted (the encryption key changed): live Pix is refused until the credentials are entered again. */
  state: z.enum(['ok', 'unreadable']),
  authorizationHint: z.string().nullable(),
  storeCodeHint: z.string().nullable(),
  verifiedAt: IsoDate.nullable(),
  updatedAt: IsoDate.nullable(),
  updatedBy: z.string().nullable(),
});
export type PixAcquirerStatusDto = z.infer<typeof PixAcquirerStatusSchema>;

/** `PUT /api/admin/acquirer/pix` and `POST …/verify`: both values, a fresh authenticator code, and the word LIVE. */
export const PixAcquirerKeysRequestSchema = z
  .object({ authorization: keyText, storeCode: keyText, totpCode: totpCodeSchema, confirm: confirmation })
  .strict();
export type PixAcquirerKeysRequest = z.infer<typeof PixAcquirerKeysRequestSchema>;
/** `DELETE /api/admin/acquirer/pix`. */
export const PixAcquirerRemoveRequestSchema = AcquirerRemoveRequestSchema;

export const PixAcquirerSaveResultSchema = z.object({
  status: PixAcquirerStatusSchema,
  /** `false` for a verify-only call: nothing was saved. */
  saved: z.boolean(),
});
export type PixAcquirerSaveResultDto = z.infer<typeof PixAcquirerSaveResultSchema>;
