import { z } from 'zod';
import { IsoDate, paginated } from './common.js';
import { CURRENCIES, type Currency } from './currency.js';
import { CardBrandSchema, ModeSchema, PaymentMethodSchema, PaymentStatusSchema, PayoutStatusSchema } from './enums.js';
import { PixStatusSchema } from './pix.js';
import { PayoutNetworkSchema } from './payout-networks.js';
import { PixKeyTypeSchema } from './pix-keys.js';
import { PayoutAccountSchema } from './payout-accounts.js';
import { optionalText, totpCodeSchema } from './validators.js';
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
  /** MB WAY only: the VAT added on top of `amount` and paid by the customer, in cents. Omitted for other methods. */
  vatAmount: z.number().int().optional(),
  /** MB WAY only: what the customer paid (`amount` + `vatAmount`). Omitted for other methods. */
  customerTotal: z.number().int().optional(),
  /** Pix only: where the charge stands (paid, refund_requested, refunded, med). Omitted for other methods. A Pix payment with `med` keeps `status: succeeded`; its chargeback is a record of its own. */
  pixStatus: PixStatusSchema.optional(),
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
    description: optionalText(200),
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

/**
 * A withdrawal, paid in USDT (ADR-0017). `amount` + `currency` is what left the balance; `fee` (US cents) is deducted from it and `usdtAmount`
 * (USDT cents) is what is sent: for a USD balance `usdtAmount = amount − fee`; for a EUR or BRL balance the amount is converted first at `exchangeRate`.
 */
export const PayoutSchema = z.object({
  id: z.string(),
  mode: ModeSchema,
  currency: CurrencySchema,
  amount: z.number().int(),
  status: PayoutStatusSchema,
  /** Where it goes, masked: "Tron (TRC20) · TXyz12…9aBc". */
  destination: z.string(),
  network: PayoutNetworkSchema.nullable(),
  /** The flat fee in US cents, frozen when the withdrawal was requested. */
  fee: z.number().int(),
  /** What is sent, in USDT cents. */
  usdtAmount: z.number().int(),
  /** USD per 1 unit of the balance's currency (EUR or BRL) as a decimal string, e.g. "1.0850"; null for USD balances (1:1). Frozen when the withdrawal was requested. */
  exchangeRate: z.string().nullable(),
  /** The blockchain transaction hash, once the withdrawal is `paid`. */
  txHash: z.string().nullable(),
  createdAt: IsoDate,
  failureReason: z.string().nullable(),
  /**
   * The rail: `usdt` (the default, absent on older records) or `pix` (BRL to a Pix key, ADR-0034). On a Pix withdrawal `amount` is what left the balance
   * (`netAmount + fee`), `fee` is in centavos, `usdtAmount` is 0, `exchangeRate` and `txHash` are null and `network` is null.
   */
  rail: z.enum(['usdt', 'pix']).optional(),
  /** Pix only: the kind of key it goes to (the key itself is only ever shown masked in `destination`). */
  pixKeyType: PixKeyTypeSchema.nullable().optional(),
  /** Pix only: what the recipient receives, in centavos. */
  netAmount: z.number().int().nullable().optional(),
  /** Pix only: the bank's end-to-end id, once the withdrawal is `paid`. */
  endToEndId: z.string().nullable().optional(),
  /** Pix only: where it was requested from (`dashboard` or the `api`). */
  source: z.enum(['dashboard', 'api']).optional(),
  /** Pix only: a large amount waits for a staff member's approval before it can be sent. */
  awaitingApproval: z.boolean().optional(),
});
export type PayoutDto = z.infer<typeof PayoutSchema>;
export const ListPayoutsQuerySchema = z.object({
  mode: ModeSchema.default('test'),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
});
export const PayoutPageSchema = paginated(PayoutSchema);
export const CreatePayoutRequestSchema = z
  .object({
    mode: ModeSchema,
    currency: CurrencySchema,
    /** What leaves the balance, in the balance's minor units; the fee is deducted from it. */
    amount: z.number().int().min(100).max(99_999_999_99),
    /** The payout account (wallet) to send to. Required in live mode (it must be approved); test mode ignores it. */
    payoutAccountId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/, 'Invalid payout account')
      .optional(),
    /** What the merchant was shown they would receive (USDT cents). A changed fee or rate refuses the request (409) rather than send something else. */
    expectedUsdtAmount: z.number().int().min(1).optional(),
    /**
     * `pix` = a withdrawal to a Pix key (BRL only, ADR-0034): then `amount` is what the RECIPIENT receives and the fee is added on top (the balance is debited
     * `amount + fee`). Implied when `payoutAccountId` is a Pix key. Omitted or `usdt` = the USDT rail described above.
     */
    rail: z.enum(['usdt', 'pix']).optional(),
    /** Pix only: what the merchant was shown they would pay in total (`amount + fee`). A changed fee refuses the request (409). */
    expectedTotal: z.number().int().min(1).optional(),
    /** A FRESH authenticator code. Required for a live withdrawal (single use: a code that was already used is refused); test withdrawals ignore it. */
    totpCode: totpCodeSchema.optional(),
  })
  .strict();
/** The merchant's request carries an idempotency key in the `Idempotency-Key` header (16-64 characters of A-Z a-z 0-9 _ -): the same key and body can never create two withdrawals. */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
/** Canceling a LIVE withdrawal needs a fresh authenticator code too. */
export const CancelPayoutRequestSchema = z.object({ totpCode: totpCodeSchema.optional() }).strict();
export type CreatePayoutRequest = z.infer<typeof CreatePayoutRequestSchema>;

// ── payout readiness (advisory; POST /api/payouts stays the authority) ───────
/** What a LIVE payout needs besides funds. Test payouts need none of them. */
export const PAYOUT_REQUIREMENT_IDS = ['identity', 'two_step', 'payout_account'] as const;
export const PayoutRequirementIdSchema = z.enum(PAYOUT_REQUIREMENT_IDS);
export type PayoutRequirementId = z.infer<typeof PayoutRequirementIdSchema>;
export const PayoutReadinessQuerySchema = z.object({ mode: ModeSchema.default('test') }).strict();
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
  /** Every required requirement is met. The available balance is checked separately, when the withdrawal is created. */
  canPayout: z.boolean(),
  requirements: z.array(PayoutRequirementSchema),
  /**
   * The merchant's payout accounts (masked labels only); empty in test mode. The `payout_account` requirement is met when at least one is `approved`:
   * `in_review` means "wait for the review", `rejected` carries the reason and allows adding a new one.
   */
  payoutAccounts: z.array(PayoutAccountSchema),
});
export type PayoutReadinessDto = z.infer<typeof PayoutReadinessSchema>;

export type { Currency };
