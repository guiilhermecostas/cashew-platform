import { z } from 'zod';

export const MODES = ['test', 'live'] as const;
export const ModeSchema = z.enum(MODES);
export type Mode = z.infer<typeof ModeSchema>;

/**
 * A payment exists only once a card was charged and has an outcome: `succeeded` or `failed`. `refunded` is only ever a later state of
 * a succeeded payment. There is no "pending" payment: a checkout link nobody has paid yet is a session (see SESSION_STATUSES).
 */
export const PAYMENT_STATUSES = ['succeeded', 'failed', 'refunded'] as const;
export const PaymentStatusSchema = z.enum(PAYMENT_STATUSES);
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;

/**
 * Status of a checkout session (a payment link, not a payment). `open` = waiting for the customer; `expired` = never paid, no payment
 * exists. Once the customer's card attempt has an outcome, the session reports that payment's status (succeeded | failed | refunded).
 */
export const SESSION_STATUSES = ['open', 'succeeded', 'failed', 'refunded', 'expired'] as const;
export const SessionStatusSchema = z.enum(SESSION_STATUSES);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const PAYMENT_METHODS = ['card', 'apple_pay', 'google_pay', 'sepa_debit', 'ideal', 'bank_transfer'] as const;
export const PaymentMethodSchema = z.enum(PAYMENT_METHODS);
/**
 * Methods Cash.ew processes today. `PAYMENT_METHODS` stays the full vocabulary so older records (and imports) still read correctly,
 * but new payments, simulated payments and the dashboard's per-method cards only use these.
 */
export const SUPPORTED_PAYMENT_METHODS = ['card', 'apple_pay', 'google_pay'] as const satisfies readonly (typeof PAYMENT_METHODS)[number][];
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

export const CARD_BRANDS = ['visa', 'mastercard'] as const;
export const CardBrandSchema = z.enum(CARD_BRANDS);
export type CardBrand = z.infer<typeof CardBrandSchema>;

export const PAYOUT_STATUSES = ['pending', 'in_transit', 'paid', 'failed'] as const;
export const PayoutStatusSchema = z.enum(PAYOUT_STATUSES);
export type PayoutStatus = z.infer<typeof PayoutStatusSchema>;

/** KYC lifecycle: not_started → in_progress → pending_review → approved | rejected (→ in_progress again). */
export const KYC_STATUSES = ['not_started', 'in_progress', 'pending_review', 'approved', 'rejected'] as const;
export const KycStatusSchema = z.enum(KYC_STATUSES);
export type KycStatus = z.infer<typeof KycStatusSchema>;

export const BUSINESS_TYPES = ['individual', 'company'] as const;
export const BusinessTypeSchema = z.enum(BUSINESS_TYPES);
export type BusinessType = z.infer<typeof BusinessTypeSchema>;

export const DOCUMENT_TYPES = ['identity_document', 'proof_of_address', 'company_registration'] as const;
export const DocumentTypeSchema = z.enum(DOCUMENT_TYPES);
export type DocumentType = z.infer<typeof DocumentTypeSchema>;

export const LEDGER_ENTRY_TYPES = ['payment', 'fee', 'refund', 'payout', 'adjustment'] as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];

/** Countries we can onboard: United States + the euro area + a few EU neighbours. ISO-3166-1 alpha-2. */
export const COUNTRIES = {
  US: 'United States',
  DE: 'Germany',
  FR: 'France',
  ES: 'Spain',
  IT: 'Italy',
  NL: 'Netherlands',
  IE: 'Ireland',
  PT: 'Portugal',
  BE: 'Belgium',
  AT: 'Austria',
  FI: 'Finland',
  LU: 'Luxembourg',
  GR: 'Greece',
  SK: 'Slovakia',
  SI: 'Slovenia',
  EE: 'Estonia',
  LV: 'Latvia',
  LT: 'Lithuania',
  MT: 'Malta',
  CY: 'Cyprus',
  HR: 'Croatia',
} as const;
export type CountryCode = keyof typeof COUNTRIES;
export const COUNTRY_CODES = Object.keys(COUNTRIES) as [CountryCode, ...CountryCode[]];
export const CountrySchema = z.enum(COUNTRY_CODES);
