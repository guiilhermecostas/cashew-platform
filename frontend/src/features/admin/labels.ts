import {
  PAYOUT_NETWORK_META,
  type KycStatus,
  type PayoutAccountStatus,
  type PayoutNetwork,
  type PayoutStatus,
  type StaffRole,
} from '@cashew/shared';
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

export const PAYOUT_LABEL: Record<PayoutAccountStatus, string> = { in_review: 'In review', approved: 'Approved', rejected: 'Rejected' };
export const PAYOUT_TONE: Record<PayoutAccountStatus, Tone> = { in_review: 'warn', approved: 'good', rejected: 'bad' };

/** The withdrawal lifecycle as the desk shows it. */
export const WITHDRAWAL_LABEL: Record<PayoutStatus, string> = {
  pending: 'Pending',
  in_transit: 'In transit',
  paid: 'Paid',
  failed: 'Failed',
  canceled: 'Canceled',
};
export const WITHDRAWAL_TONE: Record<PayoutStatus, Tone> = {
  pending: 'warn',
  in_transit: 'brand',
  paid: 'good',
  failed: 'bad',
  canceled: 'neutral',
};
export const networkLabel = (n: PayoutNetwork | null): string => (n ? PAYOUT_NETWORK_META[n].label : '—');

export const ROLE_LABEL: Record<StaffRole, string> = {
  support: 'Support',
  reviewer: 'Reviewer',
  admin: 'Administrator',
  custom: 'Custom access',
};

export const DOCUMENT_LABEL: Record<string, string> = {
  identity_document: 'Identity document',
  proof_of_address: 'Proof of address',
  company_registration: 'Company registration',
  company_tax_registration: 'Tax registration',
};

/** "legalFirstName" → "Legal first name". */
export const fieldLabel = (key: string) => humanize(key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase());

/** Fields a reviewer should not have lying open on a screen others may see: shown masked until asked for. */
export const MASKED_FIELDS: ReadonlySet<string> = new Set(['registrationNumber', 'taxId']);

export const formatBytes = (n: number) =>
  n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** What an audit event type reads like on the overview. Unknown types fall back to their last two words ("kyc.approved" → "Kyc approved"). */
const EVENT_LABEL: Record<string, string> = {
  'admin.login.success': 'Staff signed in',
  'admin.login.failed': 'Failed staff sign-in',
  'admin.login.challenge': 'Staff sign-in started',
  'admin.mfa.failed': 'Wrong authenticator code',
  'admin.step_up': 'Fresh code confirmed',
  'admin.step_up.failed': 'Wrong code for a decision',
  'admin.password.changed': 'Staff password changed',
  'admin.staff.created': 'Staff member added',
  'admin.staff.invited': 'Team member invited',
  'admin.staff.invite_resent': 'Invitation sent again',
  'admin.staff.invite_revoked': 'Invitation revoked',
  'admin.staff.invite_accepted': 'Invitation accepted',
  'admin.staff.permissions_changed': 'Staff access changed',
  'admin.kyc.approved': 'Verification approved',
  'admin.kyc.rejected': 'Verification rejected',
  'admin.kyc.details_viewed': 'Application opened',
  'admin.kyc.document_viewed': 'Document opened',
  'admin.payout_account.approved': 'Payout wallet approved',
  'admin.payout_account.rejected': 'Payout wallet rejected',
  'admin.merchant.blocked': 'Merchant blocked',
  'admin.merchant.unblocked': 'Merchant unblocked',
  'admin.acquirer.updated': 'Provider keys changed',
  'admin.fees.rule_set': 'Fee rate changed',
  'login.success': 'Merchant signed in',
  'login.mfa_challenge': 'Merchant sign-in (code asked)',
  'login.mfa_failed': 'Wrong merchant authenticator code',
  'user.signup': 'Merchant signed up',
  'signup.started': 'Sign-up started',
  'login.failed': 'Failed merchant sign-in',
  'kyc.submitted': 'Verification submitted',
  'payout.created': 'Withdrawal requested',
};
export const eventLabel = (type: string): string => EVENT_LABEL[type] ?? humanize(type.split('.').slice(-2).join(' ').replace(/_/g, ' '));
