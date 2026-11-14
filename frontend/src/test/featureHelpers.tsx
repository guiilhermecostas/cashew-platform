import type { KycStateDto } from '@cashew/shared';

export const kycState = (over: Partial<KycStateDto> = {}): KycStateDto => ({
  status: 'not_started',
  businessType: null,
  country: null,
  submittedAt: null,
  reviewedAt: null,
  rejectionReason: null,
  steps: { business: false, details: false, documents: false, payout: false },
  details: null,
  documents: [],
  payoutAccounts: [],
  requiredDocuments: [],
  documentRequirements: [],
  ...over,
});
