import { z } from 'zod';
import { IsoDate } from './common.js';
import { BusinessTypeSchema, CountrySchema, DocumentTypeSchema, KycStatusSchema } from './enums.js';
import {
  birthDateSchema,
  ibanSchema,
  nameSchema,
  optionalText,
  routingNumberSchema,
  shortText,
  usAccountNumberSchema,
} from './validators.js';

/** KYC is a 4-step wizard that lives INSIDE the authenticated app. Each step is saved independently (drafts). */

// Step 1 — what kind of business, where
export const KycBusinessStepSchema = z.object({ businessType: BusinessTypeSchema, country: CountrySchema }).strict();
export type KycBusinessStep = z.infer<typeof KycBusinessStepSchema>;

const addressShape = {
  addressLine1: shortText(120),
  addressLine2: optionalText(120),
  city: shortText(80),
  state: optionalText(80),
  postalCode: shortText(20),
};

// Step 2 — legal details (shape depends on businessType)
export const KycIndividualDetailsSchema = z
  .object({
    businessType: z.literal('individual'),
    legalFirstName: nameSchema,
    legalLastName: nameSchema,
    dateOfBirth: birthDateSchema,
    ...addressShape,
  })
  .strict();
export const KycCompanyDetailsSchema = z
  .object({
    businessType: z.literal('company'),
    legalName: shortText(120),
    registrationNumber: shortText(40),
    taxId: optionalText(40),
    website: optionalText(200),
    ...addressShape,
    representativeFirstName: nameSchema,
    representativeLastName: nameSchema,
    representativeTitle: shortText(60),
    representativeDateOfBirth: birthDateSchema,
  })
  .strict();
export const KycDetailsRequestSchema = z.discriminatedUnion('businessType', [KycIndividualDetailsSchema, KycCompanyDetailsSchema]);
export type KycDetailsRequest = z.infer<typeof KycDetailsRequestSchema>;

// Step 3 — documents (multipart upload, see API docs). Allowed: PDF/JPEG/PNG, ≤ 5 MB.
export const KYC_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const KYC_ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export const KycDocumentSchema = z.object({
  id: z.string(),
  type: DocumentTypeSchema,
  originalName: z.string(),
  sizeBytes: z.number().int(),
  uploadedAt: IsoDate,
});
export type KycDocumentDto = z.infer<typeof KycDocumentSchema>;

// Step 4 — payout bank account. EUR → IBAN (SEPA). USD → ABA routing + account number.
export const BankAccountRequestSchema = z.discriminatedUnion('currency', [
  z.object({ currency: z.literal('EUR'), accountHolder: nameSchema, iban: ibanSchema }).strict(),
  z
    .object({
      currency: z.literal('USD'),
      accountHolder: nameSchema,
      routingNumber: routingNumberSchema,
      accountNumber: usAccountNumberSchema,
    })
    .strict(),
]);
export type BankAccountRequest = z.infer<typeof BankAccountRequestSchema>;
export const BANK_ACCOUNT_STATUSES = ['in_review', 'approved', 'rejected'] as const;
export const BankAccountStatusSchema = z.enum(BANK_ACCOUNT_STATUSES);
export type BankAccountStatus = z.infer<typeof BankAccountStatusSchema>;
export const BankAccountSchema = z.object({
  id: z.string(),
  currency: z.enum(['USD', 'EUR']),
  accountHolder: z.string(),
  /** Masked: "•••• 1234". Full numbers are encrypted at rest and never returned. */
  label: z.string(),
  /** A live payout may only go to an `approved` account. Approval is manual (identity review, or Cash.ew staff for accounts added later). */
  status: BankAccountStatusSchema,
  /** Why it was rejected (only when `status` is `rejected`). */
  rejectionReason: z.string().nullable(),
  createdAt: IsoDate,
});
export type BankAccountDto = z.infer<typeof BankAccountSchema>;

export const KycStateSchema = z.object({
  status: KycStatusSchema,
  businessType: BusinessTypeSchema.nullable(),
  country: CountrySchema.nullable(),
  submittedAt: IsoDate.nullable(),
  reviewedAt: IsoDate.nullable(),
  rejectionReason: z.string().nullable(),
  steps: z.object({ business: z.boolean(), details: z.boolean(), documents: z.boolean(), payout: z.boolean() }),
  /** Non-sensitive echo of step 2 so the form can be pre-filled. National IDs / tax IDs are never echoed. */
  details: z.record(z.string()).nullable(),
  documents: z.array(KycDocumentSchema),
  bankAccounts: z.array(BankAccountSchema),
  /** Which document types are required for this businessType/country. */
  requiredDocuments: z.array(DocumentTypeSchema),
});
export type KycStateDto = z.infer<typeof KycStateSchema>;
