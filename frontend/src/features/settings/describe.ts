import { humanize } from '../../lib/format';

/** "Mozilla/5.0 (Macintosh; …) Chrome/120 Safari/537" → "Chrome on macOS". Display only; never trusted. */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\/|CriOS\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : null;
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X|Macintosh/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /CrOS/.test(ua)
            ? 'ChromeOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? 'Unknown device';
}

export type EventTone = 'neutral' | 'good' | 'warn' | 'bad';
export interface EventInfo {
  label: string;
  tone: EventTone;
}

const KNOWN: Record<string, EventInfo> = {
  'user.signup': { label: 'Account created', tone: 'good' },
  'email.verified': { label: 'Email address verified', tone: 'good' },
  'login.success': { label: 'Signed in', tone: 'neutral' },
  'login.failed': { label: 'Failed sign-in attempt', tone: 'bad' },
  'login.mfa_challenge': { label: 'Asked for a verification code', tone: 'neutral' },
  'login.mfa_failed': { label: 'Incorrect verification code', tone: 'bad' },
  logout: { label: 'Signed out', tone: 'neutral' },
  'password.changed': { label: 'Password changed', tone: 'warn' },
  'password.reset_requested': { label: 'Password reset requested', tone: 'neutral' },
  'password.reset': { label: 'Password reset', tone: 'warn' },
  'reauth.success': { label: 'Password confirmed for a sensitive action', tone: 'neutral' },
  'reauth.failed': { label: 'Password confirmation failed', tone: 'bad' },
  'mfa.enabled': { label: 'Two-factor authentication turned on', tone: 'good' },
  'mfa.disabled': { label: 'Two-factor authentication turned off', tone: 'warn' },
  'mfa.backup_code_used': { label: 'Backup code used to sign in', tone: 'warn' },
  'mfa.backup_codes_regenerated': { label: 'New backup codes generated', tone: 'neutral' },
  'session.revoked': { label: 'A device was signed out', tone: 'neutral' },
  'session.revoked_others': { label: 'Signed out all other devices', tone: 'neutral' },
  'profile.updated': { label: 'Profile updated', tone: 'neutral' },
  'kyc.business_saved': { label: 'Verification: business details saved', tone: 'neutral' },
  'kyc.details_saved': { label: 'Verification: legal details saved', tone: 'neutral' },
  'kyc.document_uploaded': { label: 'Verification document uploaded', tone: 'neutral' },
  'kyc.document_deleted': { label: 'Verification document removed', tone: 'neutral' },
  'kyc.document_downloaded': { label: 'Verification document downloaded', tone: 'neutral' },
  'kyc.payout_account_added': { label: 'Payout wallet added', tone: 'neutral' },
  'kyc.payout_account_removed': { label: 'Payout wallet removed', tone: 'neutral' },
  'payout_account.code_sent': { label: 'Payout wallet code e-mailed', tone: 'neutral' },
  'payout_account.code_resent': { label: 'Payout wallet code e-mailed again', tone: 'neutral' },
  'payout_account.confirm_failed': { label: 'Wrong code when adding a payout wallet', tone: 'bad' },
  'payout_account.request_locked': { label: 'Adding a payout wallet was locked after too many wrong codes', tone: 'bad' },
  'payout_account.submitted': { label: 'Payout wallet submitted for review', tone: 'neutral' },
  'payout_account.approved': { label: 'Payout wallet approved', tone: 'good' },
  'payout_account.rejected': { label: 'Payout wallet rejected', tone: 'bad' },
  'payout_account.removed': { label: 'Payout wallet removed', tone: 'neutral' },
  'kyc.submitted': { label: 'Identity verification submitted', tone: 'neutral' },
  'kyc.approved': { label: 'Identity verification approved', tone: 'good' },
  'kyc.rejected': { label: 'Identity verification not approved', tone: 'bad' },
  'apikey.created': { label: 'API key created', tone: 'neutral' },
  'apikey.revoked': { label: 'API key revoked', tone: 'warn' },
  'webhook.created': { label: 'Webhook endpoint added', tone: 'neutral' },
  'webhook.updated': { label: 'Webhook endpoint updated', tone: 'neutral' },
  'webhook.deleted': { label: 'Webhook endpoint deleted', tone: 'neutral' },
  'payment.test_created': { label: 'Test payment created', tone: 'neutral' },
  'payment.refunded': { label: 'Payment refunded', tone: 'neutral' },
  'payout.created': { label: 'Withdrawal requested', tone: 'neutral' },
  'payout.canceled': { label: 'Withdrawal canceled', tone: 'neutral' },
  'payout.paid': { label: 'Withdrawal paid', tone: 'good' },
  'payout.failed': { label: 'Withdrawal failed, amount returned', tone: 'warn' },
  'payout.refused': { label: 'A withdrawal request was refused', tone: 'warn' },
};

/** Friendly label for an audit event type; unknown types fall back to a readable version of the raw name. */
export function describeEvent(type: string): EventInfo {
  return KNOWN[type] ?? { label: humanize(type.replace(/[._]/g, ' ')), tone: 'neutral' };
}
