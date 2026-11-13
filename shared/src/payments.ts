import { z } from 'zod';
import { IsoDate, paginated } from './common.js';
import { CURRENCIES, type Currency } from './currency.js';
import { CardBrandSchema, ModeSchema, PaymentMethodSchema, PaymentStatusSchema } from './enums.js';
import { BankAccountStatusSchema } from './kyc.js';
import { PAYMENT_MAX_RANGE_DAYS, PaymentFilterMethodSchema, PaymentSearchSchema } from './payment-search.js';

export const CurrencySchema = z.enum(CURRENCIES);

export const PaymentSchema = z.object({
  id: z.string(),
  mode: ModeSchema,
  amount: z.number().int(),
  currency: CurrencySchema,
  /** Processing fee charged to the merchant (minor units). */
  fee: z.number().int(),
  /** amount − fee for succeeded payments, otherwise 0. */
  net: z.number().int(),
  status: PaymentStatusSchema,
  method: PaymentMethodSchema,
  /** Card network, only for method = 'card' (otherwise null). */
  cardBrand: CardBrandSchema.nullable(),
  description: z.string().nullable(),
  customerEmail: z.string().nullable(),
  failureCode: z.string().nullable(),
  createdAt: IsoDate,
});
export type PaymentDto = z.infer<typeof PaymentSchema>;
export const PaymentPageSchema = paginated(PaymentSchema).extend({
  /** Only when asked for (`includeTotal=true`) and only on the first page (no cursor): matches for the current filters, exact up to PAYMENT_TOTAL_CAP, then `totalCapped` is true. */
  total: z.number().int().min(0).optional(),
  totalCapped: z.boolean().optional(),
});
export type PaymentPageDto = z.infer<typeof PaymentPageSchema>;

const DAY_MS = 86_400_000;
/** An ISO instant (any offset) normalised to UTC `…Z`, the format `payments.created_at` is stored in. */
const IsoInstant = z
  .string()
  .datetime({ offset: true })
  .transform((s) => new Date(s).toISOString());

/**
 * Query of `GET /api/payments`. Unknown parameters are refused. `createdFrom` is inclusive and `createdTo` exclusive (a half-open range, so
 * "a whole local day" is `[start of day, start of next day)` with no end-of-day rounding); the dashboard converts the viewer's calendar days
 * with the browser's time zone, so the API needs none. The account always comes from the session, never from the query.
 */
export const ListPaymentsQuerySchema = z
  .object({
    mode: ModeSchema.default('test'),
    status: PaymentStatusSchema.optional(),
    currency: CurrencySchema.optional(),
    /** Words are AND-ed; each matches e-mail, description, payment id, amount or the method / status label. */
    q: PaymentSearchSchema.optional(),
    method: PaymentFilterMethodSchema.optional(),
    createdFrom: IsoInstant.optional(),
    createdTo: IsoInstant.optional(),
    /** `true` adds `total` / `totalCapped` to the FIRST page (no cursor). Off by default, so the response of existing clients does not change. */
    includeTotal: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().max(200).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.createdFrom || !v.createdTo) return;
    const span = Date.parse(v.createdTo) - Date.parse(v.createdFrom);
    if (span <= 0) ctx.addIssue({ code: 'custom', path: ['createdTo'], message: 'The end of the range must be after its start' });
    else if (span > (PAYMENT_MAX_RANGE_DAYS + 1) * DAY_MS)
      ctx.addIssue({ code: 'custom', path: ['createdTo'], message: `Choose a range of at most ${PAYMENT_MAX_RANGE_DAYS} days` });
  });
export type ListPaymentsQuery = z.infer<typeof ListPaymentsQuerySchema>;

/** Sandbox only: create a simulated payment so the dashboard has something to show. */
export const CreateTestPaymentRequestSchema = z
  .object({
    amount: z.number().int().min(50).max(99_999_999),
    currency: CurrencySchema,
    description: z.string().trim().max(200).optional(),
    outcome: z.enum(['succeeded', 'failed', 'random']).default('succeeded'),
  })
  .strict();
export type CreateTestPaymentRequest = z.infer<typeof CreateTestPaymentRequestSchema>;

export const OverviewQuerySchema = z.object({
  mode: ModeSchema.default('test'),
  days: z.coerce
    .number()
    .int()
    .refine((d) => [7, 30, 90].includes(d))
    .default(30),
});
/**
 * Statistics of one slice (a method or a card network) in the window.
 * total = every payment that has an outcome; approved = succeeded OR refunded (a refunded payment WAS approved, so refunds never lower the approval rate);
 * successRate = approved / total (0..1, 0 when total is 0); amount = volume of payments still in status `succeeded` (same basis as `gross`);
 * series = approved payments per UTC day, aligned with the overview `series`.
 */
const BreakdownStats = {
  total: z.number().int(),
  approved: z.number().int(),
  successRate: z.number(),
  amount: z.number().int(),
  series: z.array(z.number().int()),
};
export const OverviewCurrencySchema = z.object({
  currency: CurrencySchema,
  gross: z.number().int(),
  net: z.number().int(),
  fees: z.number().int(),
  succeededCount: z.number().int(),
  failedCount: z.number().int(),
  /** Fraction between 0 and 1 (0.9 = 90%): processed payments that did not fail. 0 when there were no payments. */
  successRate: z.number(),
  previousGross: z.number().int(),
  series: z.array(z.object({ date: z.string(), gross: z.number().int(), previousGross: z.number().int(), count: z.number().int() })),
  /** Payments refunded in the window (count + sum of their amounts). */
  refunded: z.object({ count: z.number().int(), amount: z.number().int() }),
  /** Per payment method (methods with at least one payment), most used first. */
  methods: z.array(z.object({ method: PaymentMethodSchema }).extend(BreakdownStats)),
  /** Card payments per card network (only payments whose network is known), most used first. Same statistics as `methods`. */
  cardBrands: z.array(z.object({ brand: CardBrandSchema }).extend(BreakdownStats)),
});
export const OverviewSchema = z.object({
  mode: ModeSchema,
  days: z.number().int(),
  currencies: z.array(OverviewCurrencySchema),
  recent: z.array(PaymentSchema),
});
export type OverviewDto = z.infer<typeof OverviewSchema>;
export type OverviewCurrencyDto = z.infer<typeof OverviewCurrencySchema>;

// ── balances & payouts ────────────────────────────────────────────────────
export const BalanceSchema = z.object({ currency: CurrencySchema, available: z.number().int(), pending: z.number().int() });
export type BalanceDto = z.infer<typeof BalanceSchema>;
export const BalancesQuerySchema = z.object({ mode: ModeSchema.default('test') });
export const BalancesResponseSchema = z.object({ mode: ModeSchema, balances: z.array(BalanceSchema), settlementDays: z.number().int() });

export const PayoutSchema = z.object({
  id: z.string(),
  mode: ModeSchema,
  currency: CurrencySchema,
  amount: z.number().int(),
  status: z.enum(['pending', 'in_transit', 'paid', 'failed']),
  destination: z.string(),
  arrivalDate: IsoDate,
  createdAt: IsoDate,
  failureReason: z.string().nullable(),
});
export type PayoutDto = z.infer<typeof PayoutSchema>;
export const ListPayoutsQuerySchema = z.object({
  mode: ModeSchema.default('test'),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
});
export const PayoutPageSchema = paginated(PayoutSchema);
export const CreatePayoutRequestSchema = z
  .object({ mode: ModeSchema, currency: CurrencySchema, amount: z.number().int().min(100).max(99_999_999_99) })
  .strict();
export type CreatePayoutRequest = z.infer<typeof CreatePayoutRequestSchema>;

// ── payout readiness (advisory; POST /api/payouts stays the authority) ───────
/** What a LIVE payout needs besides funds. Test payouts need none of them. */
export const PAYOUT_REQUIREMENT_IDS = ['identity', 'two_step', 'bank_account'] as const;
export const PayoutRequirementIdSchema = z.enum(PAYOUT_REQUIREMENT_IDS);
export type PayoutRequirementId = z.infer<typeof PayoutRequirementIdSchema>;
export const PayoutReadinessQuerySchema = z.object({ mode: ModeSchema.default('test'), currency: CurrencySchema }).strict();
export type PayoutReadinessQuery = z.infer<typeof PayoutReadinessQuerySchema>;
export const PayoutRequirementSchema = z.object({
  id: PayoutRequirementIdSchema,
  /** false = does not apply in this mode (test payouts); such a requirement is always `met`. */
  required: z.boolean(),
  met: z.boolean(),
});
export type PayoutRequirementDto = z.infer<typeof PayoutRequirementSchema>;
export const PayoutReadinessSchema = z.object({
  mode: ModeSchema,
  currency: CurrencySchema,
  /** Every required requirement is met. The available balance is checked separately, when the payout is created. */
  canPayout: z.boolean(),
  requirements: z.array(PayoutRequirementSchema),
  /**
   * The payout account in this currency (masked label only); null in test mode or when there is none. The `bank_account` requirement is met only
   * when its status is `approved`: `in_review` means "wait for the review", `rejected` carries the reason and allows adding a new one.
   */
  bankAccount: z
    .object({ id: z.string(), label: z.string(), status: BankAccountStatusSchema, rejectionReason: z.string().nullable() })
    .nullable(),
});
export type PayoutReadinessDto = z.infer<typeof PayoutReadinessSchema>;

export type { Currency };
