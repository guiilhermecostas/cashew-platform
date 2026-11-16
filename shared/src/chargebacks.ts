import { z } from 'zod';
import { IsoDate, paginated } from './common.js';
import { CURRENCIES } from './currency.js';
import { ModeSchema } from './enums.js';
import { PaymentSearchSchema } from './payment-search.js';

/**
 * Chargebacks (ADR-0029): the cardholder's bank takes a payment back and the merchant is asked to answer. A chargeback is a record of its own, never a
 * payment status (ADR-0010 stays true): the payment keeps `succeeded`; the money movement is two ledger entries (the debit when it opens, the credit
 * back when it is won). Every chargeback must be ANSWERED by the merchant (contest it with an explanation, or accept it), and staff follow all of them.
 * One file for the contract of the merchant API, the staff API and the screens; reference for engineers: docs/chargebacks.md.
 */

/** Why the cardholder disputed (neutral vocabulary, the same whichever provider reported it). */
export const CHARGEBACK_REASONS = [
  'fraudulent',
  'unrecognized',
  'product_not_received',
  'product_unacceptable',
  'duplicate',
  'subscription_canceled',
  'credit_not_processed',
  'general',
] as const;
export const ChargebackReasonSchema = z.enum(CHARGEBACK_REASONS);
export type ChargebackReason = z.infer<typeof ChargebackReasonSchema>;

/** needs_response → under_review (answered) → won | lost. A won chargeback returns the money; a lost one keeps it debited. */
export const CHARGEBACK_STATUSES = ['needs_response', 'under_review', 'won', 'lost'] as const;
export const ChargebackStatusSchema = z.enum(CHARGEBACK_STATUSES);
export type ChargebackStatus = z.infer<typeof ChargebackStatusSchema>;
/** Statuses in which the money is still in dispute (the payment cannot be refunded meanwhile). */
export const CHARGEBACK_OPEN_STATUSES = ['needs_response', 'under_review'] as const;

/** Where it came from: the payment provider, a staff member who registered it, or a test-mode simulation by the merchant. */
export const CHARGEBACK_SOURCES = ['provider', 'staff', 'simulation'] as const;
export const ChargebackSourceSchema = z.enum(CHARGEBACK_SOURCES);
export type ChargebackSource = z.infer<typeof ChargebackSourceSchema>;

export const CHARGEBACK_RESPONSE_KINDS = ['contest', 'accept'] as const;
export const ChargebackResponseKindSchema = z.enum(CHARGEBACK_RESPONSE_KINDS);
export type ChargebackResponseKind = z.infer<typeof ChargebackResponseKindSchema>;

export const CHARGEBACK_LIMITS = {
  /** Days the merchant has to answer, from the moment the chargeback opens. */
  respondWithinDays: 7,
  /** A contest needs an explanation of at least this many characters (a bare "no" helps nobody); an acceptance needs none. */
  contestMinChars: 20,
  responseMaxChars: 4_000,
  noteMaxChars: 2_000,
  /** The window the summary and the chargeback rate look at. */
  statsWindowDays: 90,
} as const;

/** Text a person typed: no control characters except new lines and tabs. */
const typedText = (max: number) =>
  z
    .string()
    .max(max, `Use at most ${max.toLocaleString('en-US')} characters`)
    // eslint-disable-next-line no-control-regex
    .refine((s) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(s), 'Remove special characters from the text');

// ── what a merchant sees ────────────────────────────────────────────────────────────────────────────────────────
export const ChargebackPaymentSchema = z.object({
  id: z.string(),
  amount: z.number().int(),
  currency: z.enum(CURRENCIES),
  method: z.string(),
  cardBrand: z.string().nullable(),
  customerEmail: z.string().nullable(),
  description: z.string().nullable(),
  createdAt: IsoDate,
});
export const ChargebackResponseSchema = z.object({
  kind: ChargebackResponseKindSchema,
  text: z.string(),
  respondedAt: IsoDate,
  /** Who on the team answered. */
  respondedBy: z.string(),
});

export const ChargebackSchema = z.object({
  id: z.string(),
  mode: ModeSchema,
  status: ChargebackStatusSchema,
  /** Needs a response and the deadline has passed. */
  overdue: z.boolean(),
  reason: ChargebackReasonSchema,
  /** The disputed amount, in the payment's currency. */
  amount: z.number().int(),
  currency: z.enum(CURRENCIES),
  source: ChargebackSourceSchema,
  openedAt: IsoDate,
  respondBy: IsoDate,
  resolvedAt: IsoDate.nullable(),
  payment: ChargebackPaymentSchema,
  response: ChargebackResponseSchema.nullable(),
});
export type ChargebackDto = z.infer<typeof ChargebackSchema>;
export const ChargebackPageSchema = paginated(ChargebackSchema);

export const CHARGEBACK_EVENT_TYPES = [
  'opened',
  'responded',
  'response_updated',
  'status_changed',
  'funds_debited',
  'funds_returned',
  'note',
] as const;
export const ChargebackEventTypeSchema = z.enum(CHARGEBACK_EVENT_TYPES);
export type ChargebackEventType = z.infer<typeof ChargebackEventTypeSchema>;
export const ChargebackEventSchema = z.object({
  id: z.string(),
  at: IsoDate,
  type: ChargebackEventTypeSchema,
  /** `system`, `merchant` (someone on the account) or `staff`. A merchant never sees a staff member's name. */
  actor: z.enum(['system', 'merchant', 'staff']),
  /** The facts of the entry (amounts, the previous and next status…); the screen writes the sentence, in the language of the person. */
  data: z.record(z.union([z.string(), z.number(), z.null()])),
});
export type ChargebackEventDto = z.infer<typeof ChargebackEventSchema>;

export const ChargebackDetailSchema = z.object({ chargeback: ChargebackSchema, events: z.array(ChargebackEventSchema) });
export type ChargebackDetailDto = z.infer<typeof ChargebackDetailSchema>;

export const ChargebackSummarySchema = z.object({
  needsResponse: z.number().int(),
  overdue: z.number().int(),
  /** The earliest deadline among those that need a response. */
  nextRespondBy: IsoDate.nullable(),
  underReview: z.number().int(),
  won: z.number().int(),
  lost: z.number().int(),
  total: z.number().int(),
});
export type ChargebackSummaryDto = z.infer<typeof ChargebackSummarySchema>;

// ── requests (merchant) ─────────────────────────────────────────────────────────────────────────────────────────
const isoOrDate = z.string().trim().min(10).max(40);
export const ListChargebacksQuerySchema = z
  .object({
    mode: ModeSchema.default('test'),
    status: ChargebackStatusSchema.optional(),
    reason: ChargebackReasonSchema.optional(),
    currency: z.enum(CURRENCIES).optional(),
    /** The customer's e-mail, a payment id (`pay_…`) or a chargeback id: same rules as the payments search. */
    q: PaymentSearchSchema.optional(),
    /** Opened between these instants (ISO-8601; `to` exclusive). */
    openedFrom: isoOrDate.optional(),
    openedTo: isoOrDate.optional(),
    minAmount: z.coerce.number().int().min(0).max(10_000_000_000).optional(),
    maxAmount: z.coerce.number().int().min(0).max(10_000_000_000).optional(),
    /** Only those that still need an answer (the to-do list). */
    needsResponse: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().max(200).optional(),
  })
  .strict();
export type ListChargebacksQuery = z.infer<typeof ListChargebacksQuerySchema>;

/** Contesting needs an explanation; accepting needs none (a reason may still be given). */
export const RespondChargebackRequestSchema = z
  .object({ kind: ChargebackResponseKindSchema, text: typedText(CHARGEBACK_LIMITS.responseMaxChars).default('') })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind === 'contest' && v.text.trim().length < CHARGEBACK_LIMITS.contestMinChars)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['text'],
        message: `Explain why this chargeback should be reversed (at least ${CHARGEBACK_LIMITS.contestMinChars} characters)`,
      });
  });
export type RespondChargebackRequest = z.input<typeof RespondChargebackRequestSchema>;

/** Test mode only: creates a chargeback on a test payment so the whole flow can be tried (nothing is real). */
export const SimulateChargebackRequestSchema = z
  .object({ reason: ChargebackReasonSchema.default('general'), amount: z.number().int().min(1).max(10_000_000_000).optional() })
  .strict();
export type SimulateChargebackRequest = z.input<typeof SimulateChargebackRequestSchema>;

// ── staff ───────────────────────────────────────────────────────────────────────────────────────────────────────
export const AdminChargebackSchema = ChargebackSchema.extend({
  accountId: z.string(),
  merchantName: z.string(),
  merchantEmail: z.string().nullable(),
  /** Staff only: who registered it, when it came from staff. */
  registeredBy: z.string().nullable(),
});
export type AdminChargebackDto = z.infer<typeof AdminChargebackSchema>;
export const AdminChargebackPageSchema = paginated(AdminChargebackSchema);

export const AdminListChargebacksQuerySchema = ListChargebacksQuerySchema.omit({ needsResponse: true })
  .extend({
    mode: ModeSchema.default('live'),
    accountId: z.string().max(60).optional(),
    /** Only overdue ones / only those not yet answered. */
    overdue: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    answered: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    source: ChargebackSourceSchema.optional(),
  })
  .strict();
export type AdminListChargebacksQuery = z.infer<typeof AdminListChargebacksQuerySchema>;

export const AdminChargebackEventSchema = ChargebackEventSchema.extend({
  visibility: z.enum(['merchant', 'staff']),
  /** The staff member's name for staff events (staff console only). */
  by: z.string().nullable(),
  /** A staff note, or the note that came with a decision (internal: the merchant never sees it). */
  note: z.string().nullable(),
});
export const AdminChargebackDetailSchema = z.object({
  chargeback: AdminChargebackSchema,
  events: z.array(AdminChargebackEventSchema),
  /** The payment as it stands, for judging the dispute. */
  payment: ChargebackPaymentSchema.extend({ fee: z.number().int(), net: z.number().int(), status: z.string() }),
  /** Signals to spot fraud and understand how this merchant operates (staff only, never shown to the merchant). */
  signals: z.object({
    merchant: z.object({
      kycStatus: z.string(),
      payments90d: z.number().int(),
      chargebacks90d: z.number().int(),
      /** Chargebacks per 10,000 successful payments in the window (basis points of a percent: 100 = 1 %). */
      rateBps: z.number().int(),
      disputed90d: z.array(z.object({ currency: z.enum(CURRENCIES), amount: z.number().int() })),
      openNeedingResponse: z.number().int(),
      overdue: z.number().int(),
    }),
    /** The same customer e-mail across the whole platform (a card tester or a fraud ring shows here). */
    customer: z.object({ payments: z.number().int(), chargebacks: z.number().int(), merchants: z.number().int() }),
  }),
});
export type AdminChargebackDetailDto = z.infer<typeof AdminChargebackDetailSchema>;

export const AdminChargebackRegisterSchema = z
  .object({
    paymentId: z.string().min(5).max(80),
    reason: ChargebackReasonSchema,
    amount: z.number().int().min(1).max(10_000_000_000).optional(),
    note: typedText(CHARGEBACK_LIMITS.noteMaxChars).optional(),
  })
  .strict();
export type AdminChargebackRegister = z.infer<typeof AdminChargebackRegisterSchema>;

/** The provider's decision. `won` returns the money to the merchant; `lost` keeps it debited. Needs the staff step-up (a recent authenticator code). */
export const AdminChargebackDecisionSchema = z
  .object({ outcome: z.enum(['won', 'lost']), note: typedText(CHARGEBACK_LIMITS.noteMaxChars).optional() })
  .strict();
export type AdminChargebackDecision = z.infer<typeof AdminChargebackDecisionSchema>;

export const AdminChargebackNoteSchema = z
  .object({ text: typedText(CHARGEBACK_LIMITS.noteMaxChars).pipe(z.string().trim().min(1, 'Write a note')) })
  .strict();
export type AdminChargebackNote = z.infer<typeof AdminChargebackNoteSchema>;
