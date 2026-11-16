import type { BusinessType, DocumentType, KycStateDto, KycStatus } from '@cashew/shared';
import { msg, t } from '../../i18n';

export const WIZARD_STEPS = [
  { id: 'business', label: msg('Business') },
  { id: 'details', label: msg('Details') },
  { id: 'documents', label: msg('Documents') },
  { id: 'payout', label: msg('Payout') },
  { id: 'review', label: msg('Review') },
] as const;
export type WizardStepId = (typeof WIZARD_STEPS)[number]['id'];

/** Where a returning user should land: the first saved-step that is not done yet, else the review screen. */
export function firstIncompleteStep(steps: KycStateDto['steps']): WizardStepId {
  if (!steps.business) return 'business';
  if (!steps.details) return 'details';
  if (!steps.documents) return 'documents';
  if (!steps.payout) return 'payout';
  return 'review';
}

export const isEditableStatus = (s: KycStatus) => s === 'not_started' || s === 'in_progress' || s === 'rejected';
export const allStepsDone = (steps: KycStateDto['steps']) => steps.business && steps.details && steps.documents && steps.payout;

export function nextStep(id: WizardStepId): WizardStepId {
  const i = WIZARD_STEPS.findIndex((s) => s.id === id);
  return WIZARD_STEPS[Math.min(WIZARD_STEPS.length - 1, i + 1)]!.id;
}
export function prevStep(id: WizardStepId): WizardStepId {
  const i = WIZARD_STEPS.findIndex((s) => s.id === id);
  return WIZARD_STEPS[Math.max(0, i - 1)]!.id;
}

export const DOCUMENT_LABELS: Record<DocumentType, { title: string; help: string }> = {
  identity_document: {
    title: msg('Government-issued ID'),
    help: msg('Passport, national ID card or driving licence. Both sides if it has two.'),
  },
  proof_of_address: { title: msg('Proof of address'), help: msg('A utility bill or bank statement from the last 3 months.') },
  company_registration: {
    title: msg('Company registration'),
    help: msg('Certificate of incorporation or an extract from the business register.'),
  },
  company_tax_registration: {
    title: msg('Tax registration'),
    help: msg('The document that shows the company’s tax registration number.'),
  },
};

export const businessTypeLabel = (type: BusinessType | null) =>
  type === 'company' ? t('Company') : type === 'individual' ? t('Individual / sole trader') : '—';
