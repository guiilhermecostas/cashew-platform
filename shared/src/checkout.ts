import { z } from 'zod';
import { IsoDate, paginated } from './common.js';
import { CURRENCIES } from './currency.js';
import { ModeSchema, SessionStatusSchema } from './enums.js';
import { emailSchema, optionalText } from './validators.js';
import {
  MbwayCustomerSchema,
  MbwaySchema,
  MbwayTestNumberSchema,
  OfferedMethodSchema,
  type OfferedMethod,
  type MbwayCustomer,
} from './mbway.js';
import { PixCheckoutSchema, PixSchema, PixStartRequestSchema, PixTestDocumentSchema, type PixStartRequest } from './pix.js';

/**
 * Payments through the Cash.ew API. Amounts are integers in minor units (cents). Currencies: USD and EUR (card, MB WAY) and BRL (Pix only).
 * A "payment session" is a payment LINK, not a payment: the merchant creates it with a secret API key, the customer pays it
 * on the hosted checkout page (Stripe Payment Element — card data never touches Cash.ew), and the result arrives via webhook.
 * The payment itself (status succeeded | failed) only exists once the customer's card attempt has an outcome.
 */

/** Smallest / largest amount accepted (minor units). 50 = $0.50 / €0.50, Stripe's minimum card charge for USD and EUR. */
export const MIN_CHARGE = 50;
export const MAX_CHARGE = 99_999_999;

/** Accepts "usd" / "EUR" / " Usd " and normalises to the uppercase enum. Anything else → "unsupported currency". */
export const CurrencyInputSchema = z
  .string({ required_error: 'Currency is required' })
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.enum(CURRENCIES, { errorMap: () => ({ message: 'Unsupported currency. Use "usd", "eur" or "brl".' }) }));

/** Free-form merchant data echoed back on the payment: max 10 keys, short strings. Never put secrets in it. */
export const MetadataSchema = z
  .record(
    z
      .string()
      .min(1)
      .max(40)
      .regex(/^[A-Za-z0-9_.-]+$/, 'Use letters, numbers, "_", "." or "-"'),
    z.string().max(200),
  )
  .refine((m) => Object.keys(m).length <= 10, 'At most 10 metadata keys');

/** https only (http://localhost is accepted for local development). Used for the "Return to merchant" link. */
export const returnUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((u) => u.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(u), 'Use an https:// URL');

const CreatePaymentSessionBase = z
  .object({
    amount: z
      .number({ required_error: 'Amount is required' })
      .int('Amount must be an integer in minor units (cents)')
      .min(MIN_CHARGE, `Minimum amount is ${MIN_CHARGE} (0.50)`)
      .max(MAX_CHARGE),
    currency: CurrencyInputSchema,
    description: optionalText(200),
    customerEmail: emailSchema.optional(),
    metadata: MetadataSchema.optional(),
    returnUrl: returnUrlSchema.optional(),
    /**
     * How the customer pays. `card` (default for USD and EUR) = the card form on the hosted checkout. `mbway` = MB WAY (Portugal, EUR only): Cash.ew asks the
     * customer to approve in their MB WAY app right away, so `customer` (name, phone, NIF) is required. `pix` = Pix (Brazil, BRL only, and the only way to
     * be paid in BRL): the response carries the code to pay, so `customer` (name, CPF/CNPJ) is required. Send either `paymentMethod` or `paymentMethods`.
     */
    paymentMethod: OfferedMethodSchema.optional(),
    /** Ways the hosted checkout offers: `['card','mbway']` shows a choice (the customer then enters their phone and NIF on the page). `['pix']` for BRL. */
    paymentMethods: z.array(OfferedMethodSchema).min(1).max(2).optional(),
    /** The payer, for MB WAY or Pix. Checked against the method in the rules below. */
    customer: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

/** The payer of a session, as the method needs it: MB WAY (name, phone, NIF) or Pix (name, CPF/CNPJ, e-mail, optional phone). */
export type SessionCustomer = MbwayCustomer | PixStartRequest;

/** The ways a request offers: `paymentMethod`, else `paymentMethods`, else Pix for BRL, else card only. */
export const offeredMethods = (v: {
  paymentMethod?: OfferedMethod | undefined;
  paymentMethods?: OfferedMethod[] | undefined;
  currency?: string | undefined;
}): OfferedMethod[] => (v.paymentMethod ? [v.paymentMethod] : (v.paymentMethods ?? [v.currency === 'BRL' ? 'pix' : 'card']));

/** Fields message of the currency rule: the API turns it into the `mbway_currency_must_be_eur` error code. */
export const MBWAY_EUR_ONLY_MESSAGE = 'MB WAY is only available in EUR';
/** Fields messages of the Pix currency rules: the API turns them into the `pix_currency_must_be_brl` error code. */
export const PIX_BRL_ONLY_MESSAGE = 'Pix is only available in BRL';
export const BRL_PIX_ONLY_MESSAGE = 'BRL can only be paid with Pix';

interface MethodFields {
  currency: string;
  paymentMethod?: OfferedMethod | undefined;
  paymentMethods?: OfferedMethod[] | undefined;
  customer?: Record<string, unknown> | undefined;
}

/** The schema that checks `customer` for the offered methods, or null when none of them takes a customer. */
const customerSchemaFor = (methods: readonly OfferedMethod[]) =>
  methods.includes('pix') ? PixStartRequestSchema : methods.includes('mbway') ? MbwayCustomerSchema : null;

/** Cross-field rules of the payment methods (shared by the API and the dashboard body). */
const refineMethods = (v: MethodFields, ctx: z.RefinementCtx) => {
  if (v.paymentMethod && v.paymentMethods)
    ctx.addIssue({ code: 'custom', path: ['paymentMethods'], message: 'Send either paymentMethod or paymentMethods, not both' });
  if (v.paymentMethods && new Set(v.paymentMethods).size !== v.paymentMethods.length)
    ctx.addIssue({ code: 'custom', path: ['paymentMethods'], message: 'List each payment method once' });
  const methods = offeredMethods(v);
  if (methods.includes('mbway') && v.currency !== 'EUR')
    ctx.addIssue({ code: 'custom', path: ['currency'], message: MBWAY_EUR_ONLY_MESSAGE });
  if (methods.includes('pix') && v.currency !== 'BRL') ctx.addIssue({ code: 'custom', path: ['currency'], message: PIX_BRL_ONLY_MESSAGE });
  else if (v.currency === 'BRL' && !(methods.length === 1 && methods[0] === 'pix'))
    ctx.addIssue({ code: 'custom', path: ['currency'], message: BRL_PIX_ONLY_MESSAGE });
  if ((v.paymentMethod === 'mbway' || v.paymentMethod === 'pix') && !v.customer)
    ctx.addIssue({
      code: 'custom',
      path: ['customer'],
      message:
        v.paymentMethod === 'pix'
          ? 'customer (name and taxId) is required for Pix'
          : 'customer (name, phone and taxId) is required for MB WAY',
    });
  const schema = customerSchemaFor(methods);
  if (v.customer && !schema) ctx.addIssue({ code: 'custom', path: ['customer'], message: 'customer is only used for MB WAY and Pix' });
  else if (v.customer && schema) {
    const parsed = schema.safeParse(v.customer);
    if (!parsed.success)
      for (const issue of parsed.error.issues) ctx.addIssue({ code: 'custom', path: ['customer', ...issue.path], message: issue.message });
  }
};

/** Replaces the loose `customer` by the validated, normalised one (runs only when every rule above held). */
const withTypedCustomer = <T extends MethodFields>(v: T): Omit<T, 'customer'> & { customer?: SessionCustomer | undefined } => {
  const { customer, ...rest } = v;
  const schema = customerSchemaFor(offeredMethods(v));
  return { ...rest, ...(customer && schema ? { customer: schema.parse(customer) as SessionCustomer } : {}) };
};

export const CreatePaymentSessionRequestSchema = CreatePaymentSessionBase.superRefine(refineMethods).transform(withTypedCustomer);

export type CreatePaymentSessionRequest = z.infer<typeof CreatePaymentSessionRequestSchema>;

/**
 * INTERNAL: which card processor sits behind a checkout. Used only by Cash.ew's own hosted checkout page. It must never
 * appear in the merchant-facing API (/v1), the dashboard, the documentation or error messages: merchants integrate with
 * Cash.ew only and must not need to know — or be able to tell — which acquirer is behind it.
 */
export const GATEWAYS = ['stripe', 'sandbox', 'eaglepay', 'pix'] as const;
export const GatewaySchema = z.enum(GATEWAYS);
export type GatewayName = z.infer<typeof GatewaySchema>;

/**
 * What the merchant's server receives. Deliberately processor-agnostic: no provider names, no provider tokens or keys.
 * The customer completes the payment on `checkoutUrl` (Cash.ew's hosted page); the merchant reads the outcome from the API.
 */
export const PaymentSessionSchema = z.object({
  id: z.string(),
  object: z.literal('payment_session'),
  mode: ModeSchema,
  amount: z.number().int(),
  currency: z.enum(CURRENCIES),
  /** open = waiting for the customer; then the payment's outcome (succeeded | failed | refunded); expired = never paid. */
  status: SessionStatusSchema,
  description: z.string().nullable(),
  customerEmail: z.string().nullable(),
  metadata: z.record(z.string()),
  /** Hosted checkout page — send the customer here. */
  checkoutUrl: z.string(),
  expiresAt: IsoDate,
  createdAt: IsoDate,
  /** Present when the link offers MB WAY: the ways it can be paid. Omitted for card-only links. */
  paymentMethods: z.array(OfferedMethodSchema).optional(),
  /** Present when the link offers MB WAY and a payment exists: how it was paid (`card` or `mbway`). */
  paymentMethod: OfferedMethodSchema.optional(),
  /** Present once an MB WAY payment was started: where it stands (awaiting_approval → succeeded | failed | expired). Null before; omitted for card-only links. */
  mbway: MbwaySchema.nullable().optional(),
  /** Present when the link is paid with Pix (BRL): the charge and where it stands (pending → paid | expired; paid → refund_requested → refunded, or med). Null before the code was generated. */
  pix: PixSchema.nullable().optional(),
});
export type PaymentSessionDto = z.infer<typeof PaymentSessionSchema>;
export const PaymentSessionPageSchema = paginated(PaymentSessionSchema);

export const RefundRequestSchema = z.object({ amount: z.number().int().min(1).max(MAX_CHARGE).optional() }).strict();
export const RefundSchema = z.object({
  /** Cash.ew refund id (`ref_…`), never a processor id. */
  id: z.string(),
  paymentId: z.string(),
  amount: z.number().int(),
  currency: z.enum(CURRENCIES),
  status: z.enum(['succeeded', 'pending']),
  createdAt: IsoDate,
});
export type RefundDto = z.infer<typeof RefundSchema>;

// ── public checkout (customer-facing, no authentication; the unguessable id is the capability) ──────────────────────
export const TestCardSchema = z.object({ number: z.string(), brand: z.string(), outcome: z.string(), scenario: z.string().optional() });
export type TestCard = z.infer<typeof TestCardSchema>;

/** Cash.ew test cards (test mode only). Use any future expiry (e.g. 12/34), any 3-digit CVC (4 for Amex) and any postal code. Test mode only. */
export const TEST_CARDS: TestCard[] = [
  { number: '4242 4242 4242 4242', brand: 'Visa', outcome: 'Payment succeeds', scenario: 'success' },
  { number: '5555 5555 5555 4444', brand: 'Mastercard', outcome: 'Payment succeeds', scenario: 'success' },
  { number: '4000 0025 0000 3155', brand: 'Visa', outcome: 'Requires 3-D Secure authentication', scenario: 'requires_authentication' },
  { number: '4000 0000 0000 9995', brand: 'Visa', outcome: 'Declined: insufficient funds', scenario: 'declined_funds' },
  { number: '4000 0000 0000 0002', brand: 'Visa', outcome: 'Declined: generic decline', scenario: 'declined' },
  { number: '4000 0000 0000 0069', brand: 'Visa', outcome: 'Declined: expired card' },
  { number: '4000 0000 0000 0127', brand: 'Visa', outcome: 'Declined: incorrect CVC' },
];
export const TEST_CARD_HELP = {
  expiry: 'Any future date, e.g. 12/34',
  cvc: 'Any 3 digits (4 for American Express)',
  postalCode: 'Any, e.g. 12345',
} as const;

/** Scenarios of the built-in sandbox gateway (used when no Stripe test key is configured). They mirror the test cards above. */
export const SANDBOX_SCENARIOS = ['success', 'requires_authentication', 'declined_funds', 'declined'] as const;
export const SandboxScenarioSchema = z.enum(SANDBOX_SCENARIOS);
export const SandboxConfirmRequestSchema = z.object({ scenario: SandboxScenarioSchema }).strict();

export const CheckoutPublicSchema = z.object({
  id: z.string(),
  mode: ModeSchema,
  gateway: GatewaySchema,
  merchantName: z.string(),
  amount: z.number().int(),
  currency: z.enum(CURRENCIES),
  description: z.string().nullable(),
  status: SessionStatusSchema,
  failureCode: z.string().nullable(),
  /** Present only while the payment can still be completed. */
  publishableKey: z.string().nullable(),
  clientSecret: z.string().nullable(),
  returnUrl: z.string().nullable(),
  expiresAt: IsoDate,
  /** Test mode only. */
  testCards: z.array(TestCardSchema).nullable(),
  /** The ways this link can be paid. */
  paymentMethods: z.array(OfferedMethodSchema).default(['card']),
  /** The current (or last) MB WAY attempt, null before the customer started one. */
  mbway: MbwaySchema.nullable().default(null),
  /** Test mode only, when MB WAY is offered: the simulator's phone numbers. */
  mbwayTestNumbers: z.array(MbwayTestNumberSchema).nullable().default(null),
  /** The current (or last) Pix charge, with the QR code while it is pending; null before the customer asked for the code. */
  pix: PixCheckoutSchema.nullable().default(null),
  /** Test mode only, when Pix is offered: the simulator's CPF numbers. */
  pixTestDocuments: z.array(PixTestDocumentSchema).nullable().default(null),
  /** True when the link already has the payer's e-mail (the page then does not ask for it). */
  hasCustomerEmail: z.boolean().default(false),
});
export type CheckoutPublicDto = z.infer<typeof CheckoutPublicSchema>;
export const CheckoutStatusSchema = z.object({
  status: SessionStatusSchema,
  failureCode: z.string().nullable(),
  returnUrl: z.string().nullable(),
  /** The MB WAY attempt, while there is one: the hosted page polls this until the customer has approved or it failed. */
  mbway: MbwaySchema.nullable().optional(),
  /** The Pix charge, while there is one: the hosted page polls this until it is paid or expired. */
  pix: PixCheckoutSchema.nullable().optional(),
});

/** Used by the dashboard ("Create payment link"): same body as the API, authenticated with the session cookie instead of a key. */
export const DashboardCreateSessionRequestSchema = CreatePaymentSessionBase.extend({ mode: ModeSchema })
  .strict()
  .superRefine(refineMethods)
  .transform(withTypedCustomer);

/** Body of `POST /api/checkout/:id/mbway`: the customer starts the MB WAY payment from the hosted page. */
export const MbwayStartRequestSchema = MbwayCustomerSchema;
