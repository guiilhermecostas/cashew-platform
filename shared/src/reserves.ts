import { z } from 'zod';
import { IsoDate, paginated } from './common.js';
import { CURRENCIES } from './currency.js';
import { totpCodeSchema } from './validators.js';

/**
 * Rolling reserve ("retenção por venda", ADR-0030): on top of the standard fees, a percentage of each LIVE sale (of the ticket, not of the net) is held
 * back from the merchant's balance. It is held for at most `holdDays` (never more than 90), covers lost chargebacks while it is held, and is released by
 * the platform on schedule or by staff on request. Staff can lock a merchant's reserve permanently when fraud is found. The default for everybody is 0 %.
 * One file for the contract of the staff API, the merchant's total and the screens; reference for engineers: docs/reserves.md.
 */
export const RESERVE_LIMITS = {
  /** 100 % of the ticket, in basis points (1 bp = 0.01 %). The reserve is also capped at what is left of the sale after the fee. */
  maxBps: 10_000,
  minHoldDays: 1,
  /** The Terms promise "up to 90 days": never more. */
  maxHoldDays: 90,
  defaultHoldDays: 90,
  noteMaxChars: 1_000,
} as const;

/** A merchant's reserve terms. Everybody starts at 0 %. */
export const ReserveTermsSchema = z.object({
  /** Basis points of each live sale held back (1000 = 10 %). */
  percentBps: z.number().int().min(0).max(RESERVE_LIMITS.maxBps),
  holdDays: z.number().int().min(RESERVE_LIMITS.minHoldDays).max(RESERVE_LIMITS.maxHoldDays),
  /** Set when staff locked the reserve permanently (fraud): nothing is released any more. */
  lockedAt: IsoDate.nullable(),
  lockReason: z.string().nullable(),
});
export type ReserveTermsDto = z.infer<typeof ReserveTermsSchema>;

export const ReserveTermsUpdateSchema = z
  .object({
    percentBps: z.number().int().min(0).max(RESERVE_LIMITS.maxBps),
    holdDays: z.number().int().min(RESERVE_LIMITS.minHoldDays).max(RESERVE_LIMITS.maxHoldDays),
  })
  .strict();
export type ReserveTermsUpdate = z.infer<typeof ReserveTermsUpdateSchema>;

// ── staff ──────────────────────────────────────────────────────────────────────────────────────────────────────
export const RESERVE_STATUSES = ['held', 'partly_released', 'released'] as const;
export const ReserveStatusSchema = z.enum(RESERVE_STATUSES);
export type ReserveStatus = z.infer<typeof ReserveStatusSchema>;

export const AdminReserveSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  merchantName: z.string(),
  merchantEmail: z.string().nullable(),
  paymentId: z.string(),
  currency: z.enum(CURRENCIES),
  /** The sale (the ticket) the reserve was taken from. */
  saleAmount: z.number().int(),
  percentBps: z.number().int(),
  /** What was held back at the time of the sale. */
  amount: z.number().int(),
  released: z.number().int(),
  /** Still held: amount − released. */
  held: z.number().int(),
  status: ReserveStatusSchema,
  /** The moment of the sale. */
  createdAt: IsoDate,
  releaseOn: IsoDate,
  /** The merchant's reserve is locked permanently. */
  locked: z.boolean(),
});
export type AdminReserveDto = z.infer<typeof AdminReserveSchema>;

export const AdminListReservesQuerySchema = z
  .object({
    accountId: z.string().max(60).optional(),
    status: ReserveStatusSchema.optional(),
    /** Only what is still held (`true`) or nothing held (`false`). */
    open: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    currency: z.enum(CURRENCIES).optional(),
    /** The sale happened between these instants (ISO-8601; `to` exclusive). */
    from: z.string().trim().min(10).max(40).optional(),
    to: z.string().trim().min(10).max(40).optional(),
    minAmount: z.coerce.number().int().min(0).max(10_000_000_000).optional(),
    maxAmount: z.coerce.number().int().min(0).max(10_000_000_000).optional(),
    /** Merchant e-mail, account id, payment id or reserve id. */
    q: z.string().trim().min(1).max(100).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().max(200).optional(),
  })
  .strict();
export type AdminListReservesQuery = z.infer<typeof AdminListReservesQuerySchema>;
export const AdminReservePageSchema = paginated(AdminReserveSchema).extend({
  /** Held right now across EVERYTHING the filters match (not just this page), per currency. */
  totals: z.array(z.object({ currency: z.enum(CURRENCIES), held: z.number().int(), count: z.number().int() })),
});
export type AdminReservePageDto = z.infer<typeof AdminReservePageSchema>;

export const RESERVE_EVENT_KINDS = ['held', 'released', 'covered_chargeback', 'sale_refunded'] as const;
export const ReserveEventSchema = z.object({
  id: z.string(),
  at: IsoDate,
  kind: z.enum(RESERVE_EVENT_KINDS),
  amount: z.number().int(),
  actor: z.enum(['system', 'staff']),
  by: z.string().nullable(),
  chargebackId: z.string().nullable(),
  note: z.string().nullable(),
  /** How a release came about: on schedule, by staff, to cover a lost chargeback, or because the sale was refunded. */
  reason: z.string().nullable(),
});
export const AdminReserveDetailSchema = z.object({
  reserve: AdminReserveSchema,
  events: z.array(ReserveEventSchema),
  payment: z.object({
    id: z.string(),
    amount: z.number().int(),
    fee: z.number().int(),
    status: z.string(),
    method: z.string(),
    customerEmail: z.string().nullable(),
    createdAt: IsoDate,
  }),
});
export type AdminReserveDetailDto = z.infer<typeof AdminReserveDetailSchema>;

/** One merchant's reserve at a glance (the staff merchant page). */
export const AdminMerchantReserveSchema = z.object({
  terms: ReserveTermsSchema,
  held: z.array(z.object({ currency: z.enum(CURRENCIES), held: z.number().int(), reserves: z.number().int() })),
  /** Released over the merchant's lifetime. */
  released: z.array(z.object({ currency: z.enum(CURRENCIES), released: z.number().int() })),
});
export type AdminMerchantReserveDto = z.infer<typeof AdminMerchantReserveSchema>;

const noteField = z.string().trim().max(RESERVE_LIMITS.noteMaxChars);

/**
 * Releasing held money by hand needs a FRESH authenticator code. Either ONE reserve (all of what is held, or `amount` of it) or EVERYTHING that is held
 * for one merchant. A locked reserve cannot be released by anyone.
 */
export const AdminReserveReleaseSchema = z
  .object({
    reserveId: z.string().min(5).max(80).optional(),
    accountId: z.string().min(5).max(80).optional(),
    amount: z.number().int().min(1).max(10_000_000_000).optional(),
    note: noteField.optional(),
    totpCode: totpCodeSchema,
  })
  .strict()
  .refine((v) => (v.reserveId ? !v.accountId : !!v.accountId), 'Choose one reserve or one merchant')
  .refine((v) => v.amount === undefined || !!v.reserveId, 'An amount can only be released from one reserve');
export type AdminReserveRelease = z.infer<typeof AdminReserveReleaseSchema>;
export const AdminReserveReleaseResultSchema = z.object({
  released: z.array(z.object({ currency: z.enum(CURRENCIES), amount: z.number().int() })),
  reserves: z.number().int(),
});

/** The word that must be typed to lock a merchant's reserve for good. */
export const RESERVE_LOCK_CONFIRMATION = 'LOCK';
export const AdminReserveLockSchema = z
  .object({ reason: noteField.min(10, 'Say why (at least 10 characters)'), confirm: z.string().max(20), totpCode: totpCodeSchema })
  .strict();
export type AdminReserveLock = z.infer<typeof AdminReserveLockSchema>;
