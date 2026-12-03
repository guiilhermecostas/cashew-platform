import {
  PAYOUT_NETWORK_META,
  type AdminPendingDto,
  type KycStatus,
  type PayoutAccountStatus,
  type PayoutNetwork,
  type PayoutStatus,
  type StaffRole,
} from '@cashew/shared';
import type { Tone } from '../../components/ui';
import { humanize, numberFormatter } from '../../lib/format';
import { msg, t } from '../../i18n';

export const KYC_LABEL: Record<KycStatus, string> = {
  not_started: msg('Not started'),
  in_progress: msg('In progress'),
  pending_review: msg('Pending review'),
  approved: msg('Verified'),
  rejected: msg('Rejected'),
};
export const KYC_TONE: Record<KycStatus, Tone> = {
  not_started: 'neutral',
  in_progress: 'info',
  pending_review: 'warn',
  approved: 'good',
  rejected: 'bad',
};

/** What a Brazilian account still owes (merchants list and page). The face states are the API's `pending.face` values. */
type PendingFace = NonNullable<AdminPendingDto['face']>;
export const PENDING_FACE_LABEL: Record<PendingFace, string> = {
  sent: msg('Face: waiting'),
  opened: msg('Face: link opened'),
  expired: msg('Face: link expired'),
  not_sent: msg('Face: e-mail not sent'),
};
export const PENDING_FACE_TONE: Record<PendingFace, Tone> = { sent: 'info', opened: 'info', expired: 'warn', not_sent: 'warn' };
export const PENDING_MFA_LABEL = msg('2FA');

export const PAYOUT_LABEL: Record<PayoutAccountStatus, string> = {
  in_review: msg('In review'),
  approved: msg('Approved'),
  rejected: msg('Rejected'),
};
export const PAYOUT_TONE: Record<PayoutAccountStatus, Tone> = { in_review: 'warn', approved: 'good', rejected: 'bad' };

/** The withdrawal lifecycle as the desk shows it. */
export const WITHDRAWAL_LABEL: Record<PayoutStatus, string> = {
  pending: msg('Pending'),
  in_transit: msg('In transit'),
  paid: msg('Paid'),
  failed: msg('Failed'),
  canceled: msg('Canceled'),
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
  support: msg('Support'),
  reviewer: msg('Reviewer'),
  admin: msg('Administrator'),
  custom: msg('Custom access'),
};

export const DOCUMENT_LABEL: Record<string, string> = {
  identity_document: msg('Identity document'),
  proof_of_address: msg('Proof of address'),
  company_registration: msg('Company registration'),
  company_tax_registration: msg('Tax registration'),
};

/** The details a merchant enters in the verification, by field name. */
const FIELD_LABEL: Record<string, string> = {
  businessType: msg('Business type'),
  country: msg('Country'),
  legalFirstName: msg('Legal first name'),
  legalLastName: msg('Legal last name'),
  dateOfBirth: msg('Date of birth'),
  taxId: msg('Tax id'),
  addressLine1: msg('Address line1'),
  addressLine2: msg('Address line2'),
  city: msg('City'),
  state: msg('State'),
  postalCode: msg('Postal code'),
  legalName: msg('Legal name'),
  registrationNumber: msg('Registration number'),
  website: msg('Website'),
  representativeFirstName: msg('Representative first name'),
  representativeLastName: msg('Representative last name'),
  representativeTitle: msg('Representative title'),
  representativeDateOfBirth: msg('Representative date of birth'),
};

/** "legalFirstName" → "Legal first name" (a field the table does not know is spelled out from its name, in English). */
export const fieldLabel = (key: string) => {
  const known = FIELD_LABEL[key];
  return known ? t(known) : humanize(key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase());
};

/** Fields a reviewer should not have lying open on a screen others may see: shown masked until asked for. */
export const MASKED_FIELDS: ReadonlySet<string> = new Set(['registrationNumber', 'taxId']);

export const formatBytes = (n: number) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${numberFormatter({ minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n / 1024 / 1024)} MB`;

/** What an audit event type reads like on the overview. Unknown types fall back to their last two words ("kyc.approved" → "Kyc approved"). */
const EVENT_LABEL: Record<string, string> = {
  'admin.login.success': msg('Staff signed in'),
  'admin.login.failed': msg('Failed staff sign-in'),
  'admin.login.challenge': msg('Staff sign-in started'),
  'admin.mfa.failed': msg('Wrong authenticator code'),
  'admin.step_up': msg('Fresh code confirmed'),
  'admin.step_up.failed': msg('Wrong code for a decision'),
  'admin.password.changed': msg('Staff password changed'),
  'admin.staff.created': msg('Staff member added'),
  'admin.staff.invited': msg('Team member invited'),
  'admin.staff.invite_resent': msg('Invitation sent again'),
  'admin.staff.invite_revoked': msg('Invitation revoked'),
  'admin.staff.invite_accepted': msg('Invitation accepted'),
  'admin.staff.permissions_changed': msg('Staff access changed'),
  'admin.staff.reset_requested': msg('Staff sign-in reset started'),
  'admin.staff.reset_resent': msg('Sign-in reset link sent again'),
  'admin.staff.reset_cancelled': msg('Staff sign-in reset cancelled'),
  'admin.staff.reset_completed': msg('Staff sign-in set up again'),
  'admin.kyc.approved': msg('Verification approved'),
  'admin.kyc.rejected': msg('Verification rejected'),
  'admin.kyc.details_viewed': msg('Application opened'),
  'admin.kyc.document_viewed': msg('Document opened'),
  'admin.payout_account.approved': msg('Payout wallet approved'),
  'admin.payout_account.rejected': msg('Payout wallet rejected'),
  'admin.merchant.blocked': msg('Merchant blocked'),
  'admin.merchant.unblocked': msg('Merchant unblocked'),
  'admin.user.password_reset_sent': msg('Password reset e-mailed'),
  'admin.meet.created': msg('Meeting started'),
  'admin.meet.joined': msg('Joined a meeting'),
  'admin.meet.ended': msg('Meeting ended for everyone'),
  'admin.user.password_reset_failed': msg('Password reset e-mail not sent'),
  'admin.acquirer.updated': msg('Provider keys changed'),
  'admin.fees.rule_set': msg('Fee rate changed'),
  'login.success': msg('Merchant signed in'),
  'login.mfa_challenge': msg('Merchant sign-in (code asked)'),
  'login.mfa_failed': msg('Wrong merchant authenticator code'),
  'user.signup': msg('Merchant signed up'),
  'signup.started': msg('Sign-up started'),
  'login.failed': msg('Failed merchant sign-in'),
  'kyc.submitted': msg('Verification submitted'),
  'payout.created': msg('Withdrawal requested'),
};
export const eventLabel = (type: string): string => {
  const known = EVENT_LABEL[type];
  return known ? t(known) : humanize(type.split('.').slice(-2).join(' ').replace(/_/g, ' '));
};
