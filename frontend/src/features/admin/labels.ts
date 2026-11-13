import type { BankAccountStatus, KycStatus, StaffRole } from '@cashew/shared';
import type { Tone } from '../../components/ui';
import { humanize } from '../../lib/format';

export const KYC_LABEL: Record<KycStatus, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  pending_review: 'Pending review',
  approved: 'Verified',
  rejected: 'Rejected',
};
export const KYC_TONE: Record<KycStatus, Tone> = {
  not_started: 'neutral',
  in_progress: 'info',
  pending_review: 'warn',
  approved: 'good',
  rejected: 'bad',
};

export const PAYOUT_LABEL: Record<BankAccountStatus, string> = { in_review: 'In review', approved: 'Approved', rejected: 'Rejected' };
export const PAYOUT_TONE: Record<BankAccountStatus, Tone> = { in_review: 'warn', approved: 'good', rejected: 'bad' };

export const ROLE_LABEL: Record<StaffRole, string> = { support: 'Support', reviewer: 'Reviewer', admin: 'Administrator' };

export const DOCUMENT_LABEL: Record<string, string> = {
  identity_document: 'Identity document',
  proof_of_address: 'Proof of address',
  company_registration: 'Company registration',
};

/** "legalFirstName" → "Legal first name". */
export const fieldLabel = (key: string) => humanize(key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase());

/** Fields a reviewer should not have lying open on a screen others may see: shown masked until asked for. */
export const MASKED_FIELDS: ReadonlySet<string> = new Set(['registrationNumber', 'taxId']);

export const formatBytes = (n: number) =>
  n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
