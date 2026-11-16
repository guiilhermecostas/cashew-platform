import { msg, t } from '../../i18n';
import { humanize } from '../../lib/format';

/** "Mozilla/5.0 (Macintosh; …) Chrome/120 Safari/537" → "Chrome on macOS". Display only; never trusted. */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return t('Unknown device');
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
  if (browser && os) return t('{browser} on {os}', { browser, os });
  return browser ?? os ?? t('Unknown device');
}

export type EventTone = 'neutral' | 'good' | 'warn' | 'bad';
export interface EventInfo {
  label: string;
  tone: EventTone;
}

const KNOWN: Record<string, EventInfo> = {
  'user.signup': { label: msg('Account created'), tone: 'good' },
  'email.verified': { label: msg('Email address verified'), tone: 'good' },
  'login.success': { label: msg('Signed in'), tone: 'neutral' },
  'login.failed': { label: msg('Failed sign-in attempt'), tone: 'bad' },
  'login.mfa_challenge': { label: msg('Asked for a verification code'), tone: 'neutral' },
  'login.mfa_failed': { label: msg('Incorrect verification code'), tone: 'bad' },
  logout: { label: msg('Signed out'), tone: 'neutral' },
  'password.changed': { label: msg('Password changed'), tone: 'warn' },
  'password.reset_requested': { label: msg('Password reset requested'), tone: 'neutral' },
  'password.reset': { label: msg('Password reset'), tone: 'warn' },
  'reauth.success': { label: msg('Password confirmed for a sensitive action'), tone: 'neutral' },
  'reauth.failed': { label: msg('Password confirmation failed'), tone: 'bad' },
  'mfa.enabled': { label: msg('Two-factor authentication turned on'), tone: 'good' },
  'mfa.disabled': { label: msg('Two-factor authentication turned off'), tone: 'warn' },
  'mfa.backup_code_used': { label: msg('Backup code used to sign in'), tone: 'warn' },
  'mfa.backup_codes_regenerated': { label: msg('New backup codes generated'), tone: 'neutral' },
  'session.revoked': { label: msg('A device was signed out'), tone: 'neutral' },
  'session.revoked_others': { label: msg('Signed out all other devices'), tone: 'neutral' },
  'profile.updated': { label: msg('Profile updated'), tone: 'neutral' },
  'kyc.business_saved': { label: msg('Verification: business details saved'), tone: 'neutral' },
  'kyc.details_saved': { label: msg('Verification: legal details saved'), tone: 'neutral' },
  'kyc.document_uploaded': { label: msg('Verification document uploaded'), tone: 'neutral' },
  'kyc.document_deleted': { label: msg('Verification document removed'), tone: 'neutral' },
  'kyc.document_downloaded': { label: msg('Verification document downloaded'), tone: 'neutral' },
  'kyc.payout_account_added': { label: msg('Payout wallet added'), tone: 'neutral' },
  'kyc.payout_account_removed': { label: msg('Payout wallet removed'), tone: 'neutral' },
  'payout_account.code_sent': { label: msg('Payout wallet code e-mailed'), tone: 'neutral' },
  'payout_account.code_resent': { label: msg('Payout wallet code e-mailed again'), tone: 'neutral' },
  'payout_account.confirm_failed': { label: msg('Wrong code when adding a payout wallet'), tone: 'bad' },
  'payout_account.request_locked': { label: msg('Adding a payout wallet was locked after too many wrong codes'), tone: 'bad' },
  'payout_account.submitted': { label: msg('Payout wallet submitted for review'), tone: 'neutral' },
  'payout_account.approved': { label: msg('Payout wallet approved'), tone: 'good' },
  'payout_account.rejected': { label: msg('Payout wallet rejected'), tone: 'bad' },
  'payout_account.removed': { label: msg('Payout wallet removed'), tone: 'neutral' },
  'kyc.submitted': { label: msg('Identity verification submitted'), tone: 'neutral' },
  'kyc.approved': { label: msg('Identity verification approved'), tone: 'good' },
  'kyc.rejected': { label: msg('Identity verification not approved'), tone: 'bad' },
  'apikey.created': { label: msg('API key created'), tone: 'neutral' },
  'apikey.revoked': { label: msg('API key revoked'), tone: 'warn' },
  'webhook.created': { label: msg('Webhook endpoint added'), tone: 'neutral' },
  'webhook.updated': { label: msg('Webhook endpoint updated'), tone: 'neutral' },
  'webhook.deleted': { label: msg('Webhook endpoint deleted'), tone: 'neutral' },
  'payment.test_created': { label: msg('Test payment created'), tone: 'neutral' },
  'payment.refunded': { label: msg('Payment refunded'), tone: 'neutral' },
  'payout.created': { label: msg('Withdrawal requested'), tone: 'neutral' },
  'payout.canceled': { label: msg('Withdrawal canceled'), tone: 'neutral' },
  'payout.paid': { label: msg('Withdrawal paid'), tone: 'good' },
  'payout.failed': { label: msg('Withdrawal failed, amount returned'), tone: 'warn' },
  'payout.refused': { label: msg('A withdrawal request was refused'), tone: 'warn' },
};

/** Friendly label for an audit event type; unknown types fall back to a readable version of the raw name. */
export function describeEvent(type: string): EventInfo {
  const known = KNOWN[type];
  return known ? { ...known, label: t(known.label) } : { label: humanize(type.replace(/[._]/g, ' ')), tone: 'neutral' };
}
