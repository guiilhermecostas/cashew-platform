import { z } from 'zod';
import { IsoDate } from './common.js';

/**
 * MB WAY (Portugal, EUR): the customer approves the payment in the MB WAY app on their phone (ADR-0022).
 *
 * Money rules (one place, used by the server, the hosted checkout and the documentation):
 *  - The merchant sets the BASE amount. Portuguese VAT of 23% is ADDED on top and paid by the customer: they pay `base + VAT`.
 *  - The VAT is rounded to the cent, half a cent UP. It is collected by the payment partner, so what the merchant is credited (and what a
 *    payment's `amount` says) is the BASE amount only; Cash.ew's fee is calculated on the base amount too.
 *  - There is no refund through the API for MB WAY.
 */
export const MBWAY_CURRENCY = 'EUR' as const;
/** 23% in basis points (1/100 of a percent). */
export const MBWAY_VAT_RATE_BPS = 2300;
export const MBWAY_VAT_RATE = MBWAY_VAT_RATE_BPS / 10_000;

/** `{ vat, total }` for a base amount in cents. Integer maths only; half a cent rounds up (4999 → 1149.77 → 1150). */
export function mbwayVat(baseAmount: number): { vat: number; total: number } {
  const vat = Math.floor((baseAmount * MBWAY_VAT_RATE_BPS + 5_000) / 10_000);
  return { vat, total: baseAmount + vat };
}

// ── what the customer gives ──────────────────────────────────────────────────
/**
 * A Portuguese MOBILE number: 9 digits starting 91, 92, 93 or 96, optionally prefixed by +351 or 00351; spaces, dots, dashes and brackets are ignored.
 * Returns the number in the form `+351912345678`, or null when it is not one.
 */
export function normalizePtMobile(input: string): string | null {
  const digits = input.trim().replace(/[\s.\-()]/g, '');
  const m = /^(?:\+351|00351)?(9[1236]\d{7})$/.exec(digits);
  return m ? `+351${m[1]}` : null;
}

/** `+351 91•••••01`: enough for the customer to recognise their number, never the whole of it. Expects a normalised number. */
export function maskPtMobile(e164: string): string {
  const n = e164.replace(/^\+351/, '');
  return n.length === 9 ? `+351 ${n.slice(0, 2)}•••••${n.slice(-2)}` : '+351 •••••••••';
}

/** Prefixes a Portuguese NIF can start with (individuals 1, 2, 3 and 45; companies and other entities 5, 6, 70-79, 8, 90, 91, 98, 99). */
const NIF_PREFIX = /^(?:1|2|3|45|5|6|70|71|72|74|75|77|78|79|8|90|91|98|99)/;

/** The Portuguese NIF: 9 digits, a known prefix and the modulo-11 check digit (weights 9 down to 2). Spaces and a leading `PT` are ignored. */
export function normalizeNif(input: string): string | null {
  const d = input
    .trim()
    .replace(/^PT/i, '')
    .replace(/[\s.-]/g, '');
  if (!/^\d{9}$/.test(d) || !NIF_PREFIX.test(d)) return null;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(d[i]) * (9 - i);
  const check = 11 - (sum % 11);
  return Number(d[8]) === (check >= 10 ? 0 : check) ? d : null;
}

export const MbwayCustomerSchema = z
  .object({
    name: z
      .string({ required_error: 'Name is required' })
      .trim()
      .min(2, 'Enter the customer’s full name')
      .max(80)
      // eslint-disable-next-line no-control-regex
      .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'Invalid characters'),
    phone: z
      .string({ required_error: 'Phone is required' })
      .max(30)
      .transform((v, ctx) => {
        const n = normalizePtMobile(v);
        if (!n) ctx.addIssue({ code: 'custom', message: 'Enter a Portuguese mobile number, e.g. +351 912 345 678' });
        return n ?? z.NEVER;
      }),
    taxId: z
      .string({ required_error: 'NIF is required' })
      .max(20)
      .transform((v, ctx) => {
        const n = normalizeNif(v);
        if (!n) ctx.addIssue({ code: 'custom', message: 'Enter a valid Portuguese NIF (9 digits)' });
        return n ?? z.NEVER;
      }),
  })
  .strict();
export type MbwayCustomer = z.infer<typeof MbwayCustomerSchema>;

// ── states ───────────────────────────────────────────────────────────────────
/** `awaiting_approval` = the customer has been asked in the app. Then the outcome: succeeded | failed | expired (no answer in time). */
export const MBWAY_STATUSES = ['awaiting_approval', 'succeeded', 'failed', 'expired'] as const;
export const MbwayStatusSchema = z.enum(MBWAY_STATUSES);
export type MbwayStatus = z.infer<typeof MbwayStatusSchema>;

/** Why an MB WAY payment did not succeed (`failureCode` of the payment and of the `mbway` object). */
export const MBWAY_FAILURE_CODES = ['mbway_declined', 'mbway_rejected', 'mbway_expired'] as const;
export const MbwayFailureCodeSchema = z.enum(MBWAY_FAILURE_CODES);
export type MbwayFailureCode = z.infer<typeof MbwayFailureCodeSchema>;
export const MBWAY_FAILURE_TEXT: Record<MbwayFailureCode, string> = {
  mbway_declined: 'The customer declined the payment in the MB WAY app.',
  mbway_rejected: 'MB WAY or the customer’s bank did not authorise the payment.',
  mbway_expired: 'The customer did not approve in time.',
};

/** What the merchant (and the hosted page) sees of an MB WAY attempt. The phone is masked; the NIF and the name are never stored or shown. */
export const MbwaySchema = z.object({
  status: MbwayStatusSchema,
  /** `+351 91•••••01`. */
  phone: z.string(),
  /** The BASE amount in cents (what the merchant receives, before fees). */
  amount: z.number().int(),
  vat: z.object({ rate: z.number(), amount: z.number().int() }),
  /** What the customer pays: amount + VAT. */
  totalAmount: z.number().int(),
  /** The customer can approve until this instant. */
  expiresAt: IsoDate,
  failureCode: MbwayFailureCodeSchema.nullable(),
});
export type MbwayDto = z.infer<typeof MbwaySchema>;

/** Which ways a payment link can be paid. `card` is the default; `mbway` needs EUR; `pix` needs BRL and is the only way to be paid in BRL. */
export const OFFERED_METHODS = ['card', 'mbway', 'pix'] as const;
export const OfferedMethodSchema = z.enum(OFFERED_METHODS);
export type OfferedMethod = z.infer<typeof OfferedMethodSchema>;

// ── test mode ────────────────────────────────────────────────────────────────
/** How long a simulated request that nobody answers stays open in test mode. */
export const MBWAY_SIMULATED_EXPIRY_SECONDS = 120;
/** Real requests expire after the time the payment partner reports (`expiresAt`); this is only the fallback. */
export const MBWAY_DEFAULT_EXPIRY_SECONDS = 4 * 60;

export type MbwayScenario = 'approved' | 'declined' | 'expired' | 'unavailable' | 'rejected';
export interface MbwayTestNumber {
  scenario: MbwayScenario;
  /** Digits only, as the customer would type them. */
  phone: string;
  outcome: string;
  /** When the outcome happens. */
  timing: string;
}
/** Test mode runs against a built-in simulator: no real charge, no real phone. Any other VALID Portuguese mobile number behaves like the first line. */
export const MBWAY_TEST_NUMBERS: readonly MbwayTestNumber[] = [
  {
    scenario: 'approved',
    phone: '910000001',
    outcome: 'The customer approves: the payment succeeds',
    timing: 'About 5 seconds after the request',
  },
  {
    scenario: 'declined',
    phone: '910000002',
    outcome: 'The customer declines: failed, mbway_declined',
    timing: 'About 3 seconds after the request',
  },
  {
    scenario: 'expired',
    phone: '910000003',
    outcome: 'Nobody answers: failed, mbway_expired',
    timing: `After ${MBWAY_SIMULATED_EXPIRY_SECONDS} seconds`,
  },
  {
    scenario: 'unavailable',
    phone: '910000004',
    outcome: 'MB WAY is unavailable: error processor_unavailable (503), nothing is created',
    timing: 'Immediately',
  },
  {
    scenario: 'rejected',
    phone: '910000005',
    outcome: 'The bank rejects it: failed, mbway_rejected',
    timing: 'About 3 seconds after the request',
  },
] as const;
/** The scenario of a (normalised) number in test mode. */
export function mbwayScenarioFor(e164: string): MbwayScenario {
  const hit = MBWAY_TEST_NUMBERS.find((t) => `+351${t.phone}` === e164);
  return hit?.scenario ?? 'approved';
}
/** Seconds after the request at which each simulated scenario answers. */
export const MBWAY_SIMULATED_DELAY_SECONDS: Record<'approved' | 'declined' | 'rejected', number> = {
  approved: 5,
  declined: 3,
  rejected: 3,
};

/** Test phone numbers as shown on the hosted page (test mode only). */
export const MbwayTestNumberSchema = z.object({ phone: z.string(), outcome: z.string(), timing: z.string() });
