import { z } from 'zod';
import { IsoDate, paginated } from './common.js';
import { MetadataSchema } from './checkout.js';
import { ModeSchema, type PayoutStatusSchema } from './enums.js';
import { PixKeySchema, PixKeyTypeSchema } from './pix-keys.js';
import { optionalText, totpCodeSchema } from './validators.js';

/**
 * Pix withdrawals and PIX OUT (ADR-0034).
 *
 * The RAIL is BRL only and has no exchange rate: a withdrawal asks for the amount the RECIPIENT must receive (`amount`, centavos); a flat fee in centavos is
 * added on top, so the balance is debited `amount + fee` (`total`). The same arithmetic runs on the server (which books it), in the web app (which previews it)
 * and in the staff console: `quotePixPayout` is the only place it lives.
 *
 * PIX OUT is a capability: a merchant's server may withdraw to ANY Pix key with a secret API key. It is off until BOTH Cash.ew staff and the merchant's owner
 * have switched it on, each with a fresh authenticator code, and a secret key only carries it when the owner asked for it at creation.
 */
export const PIX_OUT_CURRENCY = 'BRL' as const;

/** Placeholders until staff set the real terms in the console (the values are centavos unless a count or hours). */
export const PIX_OUT_DEFAULTS = {
  fee: 300, // R$ 3.00 flat, added on top of what the recipient receives
  min: 1_000, // R$ 10.00: the smallest amount a recipient may receive
  maxPerTransfer: 5_000_000, // R$ 50,000.00 debited at once (amount + fee)
  maxDaily: 10_000_000, // R$ 100,000.00 debited in a rolling 24 hours (pending ones count)
  maxPerHour: 10, // transfers requested in a rolling hour
  approvalThreshold: 1_000_000, // R$ 10,000.00 or more waits for a staff member's approval before it can be sent
  cooloffHours: 24, // after the merchant switches PIX OUT on, and after a new key that carries it is created
} as const;
export const PIX_OUT_BOUNDS = {
  fee: { min: 0, max: 100_000 },
  min: { min: 100, max: 1_000_000 },
  amount: { min: 100, max: 99_999_999 },
  perHour: { min: 1, max: 1_000 },
  cooloffHours: { min: 0, max: 720 },
} as const;
/** The API refuses a withdrawal request without this header (1-64 characters). */
export const PIX_OUT_IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{16,64}$/;
/** The same destination and amount asked for again within this many seconds, under a DIFFERENT idempotency key, is refused as a probable duplicate. */
export const PIX_OUT_DUPLICATE_WINDOW_SECONDS = 120;

export interface PixTerms {
  fee: number;
  min: number;
}
export type PixQuote =
  | { ok: true; net: number; fee: number; total: number }
  | { ok: false; reason: 'below_minimum'; minimum: number }
  | { ok: false; reason: 'invalid_amount' };

/** What a recipient gets (`net`), the flat fee and what leaves the balance (`total = net + fee`). Integer arithmetic only; anything that is not a positive safe integer is refused. */
export function quotePixPayout(input: { net: number; terms: PixTerms }): PixQuote {
  const { net, terms } = input;
  if (!Number.isSafeInteger(net) || net < 1 || !Number.isSafeInteger(terms.fee) || terms.fee < 0)
    return { ok: false, reason: 'invalid_amount' };
  if (net < terms.min) return { ok: false, reason: 'below_minimum', minimum: terms.min };
  const total = net + terms.fee;
  if (!Number.isSafeInteger(total)) return { ok: false, reason: 'invalid_amount' };
  return { ok: true, net, fee: terms.fee, total };
}

/**
 * The end-to-end id the bank gives a Pix payment: `E` (payment) or `D` (return), the 8-digit ISPB of the institution, the date and time as 12 digits (YYYYMMDDHHmm)
 * and 11 letters or digits: 32 characters. The shape is checked, never the bank.
 */
export const END_TO_END_RE = /^[ED]\d{8}\d{12}[A-Za-z0-9]{11}$/;
export const normalizeEndToEndId = (raw: string): string | null => {
  const v = raw.trim();
  return END_TO_END_RE.test(v) ? v : null;
};

// ── the merchant's own terms, as the dashboard shows them ───────────────────
export const PixPayoutTermsSchema = z.object({
  fee: z.number().int(),
  min: z.number().int(),
  maxPerTransfer: z.number().int(),
  maxDaily: z.number().int(),
  maxPerHour: z.number().int(),
  approvalThreshold: z.number().int(),
  /** A saved Pix key cannot receive a withdrawal until this many hours after it was approved. */
  keyCooloffHours: z.number().int(),
  /** Withdrawals are paused until this instant because the password or two-factor authentication changed recently. */
  pausedUntil: IsoDate.nullable(),
});
export type PixPayoutTerms = z.infer<typeof PixPayoutTermsSchema>;

// ── PIX OUT: the two switches ───────────────────────────────────────────────
export const PixOutStateSchema = z.object({
  /** Cash.ew staff allowed it for this merchant. */
  staffEnabled: z.boolean(),
  /** The merchant's owner switched it on in Settings (only meaningful once staff allowed it). */
  merchantEnabled: z.boolean(),
  /** Both are on AND the cool-off after switching on has passed: the API will accept requests. */
  active: z.boolean(),
  /** The API accepts nothing before this instant (the pause after switching on); null = no pause. */
  cooloffUntil: IsoDate.nullable(),
  /** Why it is not active, in one stable word for the screen: `staff_off` | `merchant_off` | `cooling_off` | `paused` | `blocked` | `kyc` | `two_step`; null when active. */
  inactiveReason: z.enum(['staff_off', 'merchant_off', 'cooling_off', 'paused', 'blocked', 'face_check', 'kyc', 'two_step']).nullable(),
  terms: PixPayoutTermsSchema,
});
export type PixOutState = z.infer<typeof PixOutStateSchema>;

/** The owner switches PIX OUT on or off: a fresh authenticator code (and the recent password confirmation, checked by the route). */
export const PixOutSwitchSchema = z.object({ enabled: z.boolean(), totpCode: totpCodeSchema }).strict();
export type PixOutSwitch = z.infer<typeof PixOutSwitchSchema>;

// ── the API (`/v1/pix-payouts`) ─────────────────────────────────────────────
/** What the merchant's server sends: the key and its type, the amount the recipient must receive (centavos), and notes of its own. */
export const CreatePixOutRequestSchema = z
  .object({
    keyType: PixKeyTypeSchema,
    key: z.string({ required_error: 'Enter the Pix key' }).max(100),
    amount: z
      .number({ required_error: 'Amount is required', invalid_type_error: 'Amount must be an integer number of centavos' })
      .int('Amount must be an integer number of centavos')
      .min(PIX_OUT_BOUNDS.amount.min, 'The amount is below the smallest allowed')
      .max(PIX_OUT_BOUNDS.amount.max, 'The amount is above the largest allowed'),
    description: optionalText(140),
    metadata: MetadataSchema.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const parsed = PixKeySchema.safeParse({ keyType: v.keyType, key: v.key });
    if (!parsed.success) for (const i of parsed.error.issues) ctx.addIssue({ code: 'custom', path: i.path, message: i.message });
  })
  .transform((v) => ({ ...v, ...PixKeySchema.parse({ keyType: v.keyType, key: v.key }) }));
export type CreatePixOutRequest = z.infer<typeof CreatePixOutRequestSchema>;

export const PIX_PAYOUT_STATUSES = ['pending_review', 'pending', 'in_transit', 'paid', 'failed', 'canceled'] as const;
export const PixPayoutStatusSchema = z.enum(PIX_PAYOUT_STATUSES);
export type PixPayoutStatus = z.infer<typeof PixPayoutStatusSchema>;

/** The API status: `pending_review` is a withdrawal that is held for a staff member's approval (a large amount), then `pending` until staff send it. */
export const pixPayoutStatusOf = (r: {
  status: z.infer<typeof PayoutStatusSchema>;
  needsApproval: boolean;
  approvedAt: string | null;
}): PixPayoutStatus => (r.status === 'pending' && r.needsApproval && !r.approvedAt ? 'pending_review' : r.status);

export const PixPayoutApiSchema = z.object({
  id: z.string(),
  object: z.literal('pix_payout'),
  mode: ModeSchema,
  status: PixPayoutStatusSchema,
  currency: z.literal(PIX_OUT_CURRENCY),
  /** What the recipient receives (centavos). */
  amount: z.number().int(),
  /** The flat fee, added on top. */
  fee: z.number().int(),
  /** What left the balance: `amount + fee`. */
  total: z.number().int(),
  keyType: PixKeyTypeSchema,
  /** The key, masked: it is never returned in full. */
  keyMasked: z.string(),
  description: z.string().nullable(),
  metadata: z.record(z.string()),
  /** The bank's end-to-end id of the payment, once it is `paid`. */
  endToEndId: z.string().nullable(),
  failureReason: z.string().nullable(),
  createdAt: IsoDate,
  idempotencyKey: z.string().nullable(),
});
export type PixPayoutApiDto = z.infer<typeof PixPayoutApiSchema>;
export const PixPayoutPageSchema = paginated(PixPayoutApiSchema);

export const ListPixPayoutsQuerySchema = z
  .object({
    status: PixPayoutStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().max(200).optional(),
  })
  .strict();
export type ListPixPayoutsQuery = z.infer<typeof ListPixPayoutsQuerySchema>;

/** `GET /v1/pix-payouts/limits`: what this merchant may ask for right now. */
export const PixOutLimitsSchema = z.object({
  active: z.boolean(),
  inactiveReason: PixOutStateSchema.shape.inactiveReason,
  mode: ModeSchema,
  fee: z.number().int(),
  min: z.number().int(),
  maxPerTransfer: z.number().int(),
  maxDaily: z.number().int(),
  usedToday: z.number().int(),
  maxPerHour: z.number().int(),
  usedThisHour: z.number().int(),
  approvalThreshold: z.number().int(),
  /** What can be debited right now: the available balance. */
  available: z.number().int(),
});
export type PixOutLimits = z.infer<typeof PixOutLimitsSchema>;

// ── staff ───────────────────────────────────────────────────────────────────
/** Staff switch the capability on or off for one merchant (administrators; a fresh authenticator code). */
export const AdminPixOutSwitchSchema = z.object({ enabled: z.boolean(), totpCode: totpCodeSchema }).strict();
export type AdminPixOutSwitch = z.infer<typeof AdminPixOutSwitchSchema>;

const nullableLimit = (min: number, max: number) => z.number().int().min(min).max(max).nullable();
/** A merchant's own terms for the Pix rail: each one or `null` to use the platform's. */
export const AdminPixTermsUpdateSchema = z
  .object({
    fee: nullableLimit(PIX_OUT_BOUNDS.fee.min, PIX_OUT_BOUNDS.fee.max),
    maxPerTransfer: nullableLimit(PIX_OUT_BOUNDS.amount.min, PIX_OUT_BOUNDS.amount.max * 100),
    maxDaily: nullableLimit(PIX_OUT_BOUNDS.amount.min, PIX_OUT_BOUNDS.amount.max * 1000),
    maxPerHour: nullableLimit(PIX_OUT_BOUNDS.perHour.min, PIX_OUT_BOUNDS.perHour.max),
    approvalThreshold: nullableLimit(PIX_OUT_BOUNDS.amount.min, PIX_OUT_BOUNDS.amount.max * 100),
  })
  .strict();
export type AdminPixTermsUpdate = z.infer<typeof AdminPixTermsUpdateSchema>;

/** The platform's defaults for the Pix rail (`payout_settings`). */
export const AdminPixSettingsSchema = z
  .object({
    fee: z.number().int().min(PIX_OUT_BOUNDS.fee.min).max(PIX_OUT_BOUNDS.fee.max),
    min: z.number().int().min(PIX_OUT_BOUNDS.min.min).max(PIX_OUT_BOUNDS.min.max),
    maxPerTransfer: z
      .number()
      .int()
      .min(PIX_OUT_BOUNDS.amount.min)
      .max(PIX_OUT_BOUNDS.amount.max * 100),
    maxDaily: z
      .number()
      .int()
      .min(PIX_OUT_BOUNDS.amount.min)
      .max(PIX_OUT_BOUNDS.amount.max * 1000),
    maxPerHour: z.number().int().min(PIX_OUT_BOUNDS.perHour.min).max(PIX_OUT_BOUNDS.perHour.max),
    approvalThreshold: z
      .number()
      .int()
      .min(PIX_OUT_BOUNDS.amount.min)
      .max(PIX_OUT_BOUNDS.amount.max * 100),
    cooloffHours: z.number().int().min(PIX_OUT_BOUNDS.cooloffHours.min).max(PIX_OUT_BOUNDS.cooloffHours.max),
  })
  .strict();
export type AdminPixSettings = z.infer<typeof AdminPixSettingsSchema>;

/** What staff see of one merchant's Pix rail: both switches, the effective terms and the keys of the platform. */
export const AdminPixOutMerchantSchema = z.object({
  staffEnabled: z.boolean(),
  staffEnabledAt: IsoDate.nullable(),
  merchantEnabled: z.boolean(),
  merchantEnabledAt: IsoDate.nullable(),
  active: z.boolean(),
  terms: z.object({
    fee: z.object({ override: z.number().int().nullable(), effective: z.number().int() }),
    maxPerTransfer: z.object({ override: z.number().int().nullable(), effective: z.number().int() }),
    maxDaily: z.object({ override: z.number().int().nullable(), effective: z.number().int() }),
    maxPerHour: z.object({ override: z.number().int().nullable(), effective: z.number().int() }),
    approvalThreshold: z.object({ override: z.number().int().nullable(), effective: z.number().int() }),
  }),
  keysWithCapability: z.number().int(),
});
export type AdminPixOutMerchant = z.infer<typeof AdminPixOutMerchantSchema>;

/** A staff member approves a held withdrawal (a large amount) so it can be sent; or completes it with the bank's end-to-end id. */
export const AdminPixPaidSchema = z.object({ endToEndId: z.string().trim().min(1, 'Enter the end-to-end id').max(40) }).strict();
export type AdminPixPaidRequest = z.infer<typeof AdminPixPaidSchema>;
