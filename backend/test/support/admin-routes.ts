import type { STAFF_PERMISSIONS } from '@cashew/shared';

// [method, url template, permission]. `:acct`, `:doc`, `:bank`, `:stf`, `:usr` are valid-looking ids of records that do not exist: an allowed role then
// gets past the guards and ends at a 404/400 of its own, a refused role gets 403 `forbidden` before anything is looked up.
export const ADMIN_ROUTES: [string, string, (typeof STAFF_PERMISSIONS)[number]][] = [
  ['GET', '/api/admin/overview', 'merchants:read'],
  ['GET', '/api/admin/merchants', 'merchants:read'],
  ['GET', '/api/admin/merchants/:acct', 'merchants:read'],
  ['POST', '/api/admin/merchants/:acct/block', 'merchants:block'],
  ['POST', '/api/admin/merchants/:acct/unblock', 'merchants:block'],
  ['POST', '/api/admin/merchants/:acct/users/:usr/password-reset', 'merchants:reset_password'],
  ['POST', '/api/admin/merchants/:acct/face-recheck', 'kyc:review'],
  ['POST', '/api/admin/merchants/:acct/face-recheck/resend', 'kyc:review'],
  ['POST', '/api/admin/merchants/:acct/face-recheck/cancel', 'kyc:review'],
  ['GET', '/api/admin/payments', 'payments:read'],
  ['GET', '/api/admin/verifications', 'kyc:review'],
  ['GET', '/api/admin/verifications/:acct', 'kyc:review'],
  ['GET', '/api/admin/verifications/:acct/documents/:doc/download', 'kyc:review'],
  ['GET', '/api/admin/verifications/:acct/face/video', 'kyc:review'],
  ['POST', '/api/admin/verifications/:acct/face/resend', 'kyc:review'],
  ['POST', '/api/admin/verifications/:acct/approve', 'kyc:review'],
  ['POST', '/api/admin/verifications/:acct/reject', 'kyc:review'],
  ['GET', '/api/admin/payout-accounts', 'payout_accounts:read'],
  ['POST', '/api/admin/payout-accounts/:bank/approve', 'payout_accounts:review'],
  ['POST', '/api/admin/payout-accounts/:bank/reject', 'payout_accounts:review'],
  ['POST', '/api/admin/payout-accounts/:bank/address', 'payouts:process'],
  ['GET', '/api/admin/audit', 'audit:read'],
  ['GET', '/api/admin/staff', 'staff:manage'],
  ['POST', '/api/admin/staff/:stf/disable', 'staff:manage'],
  ['POST', '/api/admin/staff/:stf/enable', 'staff:manage'],
  // invitations and each member's access (ADR-0023)
  ['GET', '/api/admin/staff/invites', 'staff:manage'],
  ['POST', '/api/admin/staff/invites', 'staff:manage'],
  ['POST', '/api/admin/staff/invites/:inv/resend', 'staff:manage'],
  ['DELETE', '/api/admin/staff/invites/:inv', 'staff:manage'],
  ['PATCH', '/api/admin/staff/:stf/permissions', 'staff:manage'],
  ['GET', '/api/admin/fees/defaults', 'fees:read'],
  ['GET', '/api/admin/merchants/:acct/fees', 'fees:read'],
  ['GET', '/api/admin/fees/preview?method=card&currency=USD&amount=10000', 'fees:read'],
  ['PUT', '/api/admin/fees/rules', 'fees:manage'],
  ['DELETE', '/api/admin/fees/rules/fee_AAAAAAAAAAAAAAAAAAAAAA', 'fees:manage'],
  ['GET', '/api/admin/withdrawals', 'payouts:read'],
  ['GET', '/api/admin/withdrawals/:po', 'payouts:read'],
  ['POST', '/api/admin/withdrawals/:po/start', 'payouts:process'],
  ['POST', '/api/admin/withdrawals/:po/paid', 'payouts:process'],
  ['POST', '/api/admin/withdrawals/:po/failed', 'payouts:process'],
  ['POST', '/api/admin/withdrawals/:po/address', 'payouts:process'],
  ['GET', '/api/admin/payout-settings', 'payouts:read'],
  ['PUT', '/api/admin/payout-settings', 'payout_settings:manage'],
  ['GET', '/api/admin/merchants/:acct/payout-terms', 'payouts:read'],
  ['PUT', '/api/admin/merchants/:acct/payout-terms', 'payout_settings:manage'],
  // the payment provider's keys (ADR-0019): administrators only, nobody else sees even the status
  ['GET', '/api/admin/acquirer', 'acquirer:read'],
  ['PUT', '/api/admin/acquirer/stripe/test', 'acquirer:manage'],
  ['POST', '/api/admin/acquirer/stripe/test/verify', 'acquirer:manage'],
  ['DELETE', '/api/admin/acquirer/stripe/test', 'acquirer:manage'],
];
export const fill = (u: string) =>
  u
    .replace(':acct', 'acct_AAAAAAAAAAAAAAAAAAAAAA')
    .replace(':doc', 'doc_AAAAAAAAAAAAAAAAAAAAAA')
    .replace(':bank', 'bank_AAAAAAAAAAAAAAAAAAAAAA')
    .replace(':stf', 'stf_AAAAAAAAAAAAAAAAAAAAAA')
    .replace(':usr', 'usr_AAAAAAAAAAAAAAAAAAAAAA')
    .replace(':po', 'po_AAAAAAAAAAAAAAAAAAAAAA')
    .replace(':inv', 'inv_AAAAAAAAAAAAAAAAAAAAAA');
export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export const bodyFor = (url: string) =>
  url.endsWith('/reject') || url.endsWith('/block') || url.endsWith('/failed')
    ? { reason: 'Not enough information.' }
    : url.endsWith('/paid')
      ? { txHash: 'ab'.repeat(32) }
      : url.endsWith('/payout-settings')
        ? {
            feeUsd: 500,
            minUsd: 10_000,
            minEur: 10_000,
            maxWithdrawalUsd: 5_000_000,
            maxDailyUsd: 10_000_000,
            walletCooloffHours: 0,
            securityPauseHours: 0,
          }
        : url.endsWith('/payout-terms')
          ? { feeUsd: null, maxWithdrawalUsd: null, maxDailyUsd: null }
          : {};
