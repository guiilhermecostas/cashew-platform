import { z } from 'zod';
import { IsoDate, paginated } from './common.js';
import { ModeSchema } from './enums.js';
import { PaymentSearchSchema } from './payment-search.js';
import { emailSchema } from './validators.js';

/**
 * Pix (Brazil, BRL): the customer pays a QR code or a "copia e cola" code in their bank app, usually within seconds (ADR-0032).
 *
 * Money rules (one place, used by the server, the hosted checkout and the documentation):
 *  - The currency is BRL, in centavos. There is no tax added on top: the customer pays `amount`, the merchant is credited `amount`, and Cash.ew's fee is
 *    calculated on it. Pix is the ONLY way to be paid in BRL, and BRL is the only currency Pix accepts.
 *  - A charge waits for the customer (`pending`) until it is paid (`paid`) or can no longer be paid (`expired`). A paid charge may later be refunded in
 *    full (`refund_requested` → `refunded`) or taken back by the customer's bank through the MED (`med`).
 *  - A charge is NOT a payment (ADR-0010): the payment exists only once money moved (`paid`), so `pending` and `expired` charges are shown in the
 *    dashboard's Pix list but never count in balances, KPIs or approval rates.
 */
export const PIX_CURRENCY = 'BRL' as const;
export const PIX_COUNTRY = 'BR';

export const PIX_LIMITS = {
  /** The smallest charge the partner takes, in centavos (R$ 5,00): below it the partner refuses `payment_amount`, so the customer is told before. */
  minAmount: 500,
  /** How long a charge can be paid, in days (the partner counts in whole days). The session's own 24 h lifetime is the same. */
  expiresInDays: 1,
  /** A new attempt on one link: at most this many per hour per link, and per payer document. */
  maxPerSessionPerHour: 5,
  maxPerDocumentPerHour: 10,
} as const;

// ── what the customer gives ──────────────────────────────────────────────────
const digitsOf = (s: string) => s.replace(/[.\-/\s]/g, '');

/** The CPF: 11 digits and the two modulo-11 check digits; sequences of one repeated digit are refused. Dots, dashes and spaces are ignored. */
export function normalizeCpf(input: string): string | null {
  const d = digitsOf(input.trim());
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return null;
  for (const n of [9, 10] as const) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Number(d[i]) * (n + 1 - i);
    const check = (sum * 10) % 11;
    if (Number(d[n]) !== (check === 10 ? 0 : check)) return null;
  }
  return d;
}

/**
 * The CNPJ: 14 characters, the last two are the modulo-11 check digits. Since 2026 the first twelve may also contain LETTERS (each character counts as
 * its ASCII code minus 48), so letters are accepted and upper-cased. Dots, dashes, slashes and spaces are ignored.
 */
export function normalizeCnpj(input: string): string | null {
  const d = digitsOf(input.trim()).toUpperCase();
  if (!/^[0-9A-Z]{12}\d{2}$/.test(d) || /^(.)\1{13}$/.test(d)) return null;
  const value = (c: string) => c.charCodeAt(0) - 48;
  const check = (len: 12 | 13) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < len; i++) sum += value(d[i]!) * weights[i]!;
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return Number(d[12]) === check(12) && Number(d[13]) === check(13) ? d : null;
}

/** A CPF or a CNPJ, as the digits (and letters) only; null when it is neither. */
export function normalizeBrTaxId(input: string): { kind: 'cpf' | 'cnpj'; value: string } | null {
  const cpf = normalizeCpf(input);
  if (cpf) return { kind: 'cpf', value: cpf };
  const cnpj = normalizeCnpj(input);
  return cnpj ? { kind: 'cnpj', value: cnpj } : null;
}

/** A Brazilian mobile number: area code (11-99), then 9 and eight digits; `+55` / `55` / `0055` in front is optional. Returns `5511999999999`, or null. */
export function normalizeBrMobile(input: string): string | null {
  const digits = input.trim().replace(/[\s.\-()]/g, '');
  const m = /^(?:\+55|0055|55)?([1-9][1-9])(9\d{8})$/.exec(digits);
  return m ? `55${m[1]}${m[2]}` : null;
}

export const PixCustomerSchema = z
  .object({
    name: z
      .string({ required_error: 'Name is required' })
      .trim()
      .min(2, 'Enter the customer’s full name')
      .max(80)
      // eslint-disable-next-line no-control-regex
      .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'Invalid characters'),
    email: emailSchema,
    taxId: z
      .string({ required_error: 'CPF or CNPJ is required' })
      .max(24)
      .transform((v, ctx) => {
        const n = normalizeBrTaxId(v);
        if (!n) ctx.addIssue({ code: 'custom', message: 'Enter a valid CPF or CNPJ' });
        return n?.value ?? z.NEVER;
      }),
    phone: z
      .string()
      .max(30)
      .transform((v, ctx) => {
        if (!v.trim()) return undefined;
        const n = normalizeBrMobile(v);
        if (!n) ctx.addIssue({ code: 'custom', message: 'Enter a Brazilian mobile number with area code, e.g. (11) 91234-5678' });
        return n ?? z.NEVER;
      })
      .optional(),
  })
  .strict();
export type PixCustomer = z.infer<typeof PixCustomerSchema>;

// ── states ───────────────────────────────────────────────────────────────────
/**
 * Where a Pix charge stands:
 *  - `pending`          the code was generated and nobody has paid yet;
 *  - `paid`             the payment was recognised: the money is booked;
 *  - `refund_requested` a refund of the whole amount was asked for and is being processed (the money leaves the balance only when it is confirmed);
 *  - `refunded`         refunded in full;
 *  - `med`              the customer's bank took it back through the MED (Mecanismo Especial de Devolução): a chargeback record is opened;
 *  - `expired`          it can no longer be paid (time ran out, or it was cancelled): no money moved.
 */
export const PIX_STATUSES = ['pending', 'paid', 'refund_requested', 'refunded', 'med', 'expired'] as const;
export const PixStatusSchema = z.enum(PIX_STATUSES);
export type PixStatus = z.infer<typeof PixStatusSchema>;

/** The states in which money was received (and, for `refund_requested`, still is until the refund is confirmed). */
export const PIX_RECEIVED_STATUSES = ['paid', 'refund_requested', 'refunded', 'med'] as const satisfies readonly PixStatus[];
/** The states that never move money: they are shown, never counted. */
export const PIX_UNPAID_STATUSES = ['pending', 'expired'] as const satisfies readonly PixStatus[];

/** Why a charge ended without being paid (`failureCode` of the `pix` object). */
export const PIX_FAILURE_CODES = ['pix_expired', 'pix_canceled'] as const;
export const PixFailureCodeSchema = z.enum(PIX_FAILURE_CODES);
export type PixFailureCode = z.infer<typeof PixFailureCodeSchema>;
export const PIX_FAILURE_TEXT: Record<PixFailureCode, string> = {
  pix_expired: 'The Pix code was not paid in time.',
  pix_canceled: 'The Pix code was cancelled and can no longer be paid.',
};

/** What the merchant sees of a Pix charge. The payer's name, CPF/CNPJ and e-mail are passed to the partner and never stored. */
export const PixSchema = z.object({
  status: PixStatusSchema,
  /** The amount in centavos (BRL): what the customer pays and what the merchant is credited, before fees. */
  amount: z.number().int(),
  /** The payer can pay until this instant. */
  expiresAt: IsoDate,
  paidAt: IsoDate.nullable(),
  refundedAt: IsoDate.nullable(),
  failureCode: PixFailureCodeSchema.nullable(),
  /** The "copia e cola" code, only while the charge is `pending` (null afterwards). */
  copyPaste: z.string().nullable(),
});
export type PixDto = z.infer<typeof PixSchema>;

/** The same, for the hosted checkout page: it also carries the QR code image (a `data:image/png;base64,…` URI), only while `pending`. */
export const PixCheckoutSchema = PixSchema.extend({ qrImage: z.string().nullable() });
export type PixCheckoutDto = z.infer<typeof PixCheckoutSchema>;

/** Body of `POST /api/checkout/:id/pix`: the customer asks for the code on the hosted page (e-mail may be omitted when the link already has one). */
export const PixStartRequestSchema = PixCustomerSchema.partial({ email: true }).strict();
export type PixStartRequest = z.infer<typeof PixStartRequestSchema>;

/** The refund of a Pix charge is always the whole amount, and it is processed by the bank: it is confirmed later, not at the time of the request. */
export const PIX_REFUND_MESSAGE = 'A Pix payment can only be refunded in full.';

// ── test mode ────────────────────────────────────────────────────────────────
// The simulator's documents and timings live in ./pix-test.ts, so the screens that do not show them do not carry them.
/** Test documents as shown on the hosted page (test mode only). */
export const PixTestDocumentSchema = z.object({ document: z.string(), outcome: z.string(), timing: z.string() });

// ── the dashboard's Pix list ─────────────────────────────────────────────────
/**
 * One line of the dashboard's Pix list (`GET /api/pix-charges`): a charge in any of its states. The list is what makes `pending` and `expired` visible (they are
 * not payments, ADR-0010), so it is the only place that shows every state; the ordinary payment list shows the ones that moved money, with the same `pixStatus`.
 * `id` is the id of the payment session; once money moved, the payment has the same id (`hasPayment`), so the row can open the payment's drawer.
 */
export const PixChargeSchema = z.object({
  id: z.string(),
  mode: ModeSchema,
  amount: z.number().int(),
  currency: z.literal(PIX_CURRENCY),
  /** The fee charged on a received payment (centavos); 0 while pending or after expiry. */
  fee: z.number().int(),
  net: z.number().int(),
  pixStatus: PixStatusSchema,
  failureCode: PixFailureCodeSchema.nullable(),
  description: z.string().nullable(),
  customerEmail: z.string().nullable(),
  createdAt: IsoDate,
  expiresAt: IsoDate,
  paidAt: IsoDate.nullable(),
  refundedAt: IsoDate.nullable(),
  /** True once a payment exists (paid, refund_requested, refunded, med): the payment's drawer can be opened with this `id`. */
  hasPayment: z.boolean(),
});
export type PixChargeDto = z.infer<typeof PixChargeSchema>;
export const PixChargePageSchema = paginated(PixChargeSchema);
export type PixChargePageDto = z.infer<typeof PixChargePageSchema>;

/** Query of `GET /api/pix-charges`. Same conventions as the payment list: `createdFrom` inclusive, `createdTo` exclusive; unknown parameters are refused. */
export const ListPixChargesQuerySchema = z
  .object({
    mode: ModeSchema.default('test'),
    status: PixStatusSchema.optional(),
    q: PaymentSearchSchema.optional(),
    createdFrom: z.string().datetime({ offset: true }).optional(),
    createdTo: z.string().datetime({ offset: true }).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().max(200).optional(),
  })
  .strict();
export type ListPixChargesQuery = z.infer<typeof ListPixChargesQuerySchema>;
