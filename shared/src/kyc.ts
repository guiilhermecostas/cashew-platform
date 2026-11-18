import { z } from 'zod';
import { IsoDate } from './common.js';
import { BusinessTypeSchema, CountrySchema, DocumentTypeSchema, KycStatusSchema } from './enums.js';
import { FaceStateSchema } from './face-verification.js';
import { DocumentRequirementStateSchema, DocumentSideSchema } from './kyc-countries.js';
import { PayoutAccountSchema } from './payout-accounts.js';
import { birthDateSchema, nameSchema, optionalText, shortText } from './validators.js';

/** KYC is a 5-step wizard that lives INSIDE the authenticated app (business, details, documents, payout wallet, review). Each step is saved independently (drafts). */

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
    /** Required (and checked) in Brazil: the CPF. Optional free text elsewhere. See tax-ids.ts. */
    taxId: optionalText(40),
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
  /** The slot the file fills (identity document, proof of address…). */
  type: DocumentTypeSchema,
  /** Which kind of document it is ("rg", "passport"…) and which side. NULL only for files uploaded before the country rules existed. */
  kind: z.string().nullable(),
  side: DocumentSideSchema.nullable(),
  /** False when the file no longer fits the rules (the country or business type changed): it is kept, but does not count until replaced. */
  counts: z.boolean(),
  originalName: z.string(),
  sizeBytes: z.number().int(),
  uploadedAt: IsoDate,
});
export type KycDocumentDto = z.infer<typeof KycDocumentSchema>;

// Step 4 — the payout wallet (USDT): the same body as Settings > Payouts, see payout-accounts.ts.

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
  payoutAccounts: z.array(PayoutAccountSchema),
  /** Which document types are required for this businessType/country. */
  requiredDocuments: z.array(DocumentTypeSchema),
  /** The country's rules for the documents, one entry per slot, with how far the person is (what is accepted, what is chosen, what is missing). */
  documentRequirements: z.array(DocumentRequirementStateSchema),
  /** The face verification of Brazilian applications (ADR-0031). Absent = nothing to do. */
  face: FaceStateSchema.optional(),
});
export type KycStateDto = z.infer<typeof KycStateSchema>;
