import {
  PAYOUT_REQUIREMENT_IDS,
  type BankAccountStatus,
  type Currency,
  type Mode,
  type PayoutReadinessDto,
  type PayoutRequirementDto,
  type PayoutRequirementId,
} from '@cashew/shared';
import type { Db } from '../../db/client.js';
import { AppError, Errors } from '../../lib/errors.js';
import type { AccountRow, UserRow } from '../../lib/session.js';
import { assertModeAllowed } from './payments.js';

/**
 * The single source of truth for what a LIVE payout needs besides funds. `POST /api/payouts` enforces these (the `assert*` functions)
 * and `GET /api/payouts/readiness` reports them (the predicates), so the two can never drift apart. Test payouts need none of them.
 */
export interface PayoutPrincipal {
  account: Pick<AccountRow, 'id' | 'kyc_status'>;
  user: Pick<UserRow, 'mfa_enabled_at'>;
}
export interface PayoutBank {
  id: string;
  label: string;
  status: BankAccountStatus;
  rejectionReason: string | null;
}

// ── predicates ──────────────────────────────────────────────────────────────
export const isIdentityVerified = (a: PayoutPrincipal): boolean => a.account.kyc_status === 'approved';
export const isTwoStepEnabled = (a: PayoutPrincipal): boolean => !!a.user.mfa_enabled_at;
/**
 * The payout account of an account in `currency`: the approved one, else the one in review, else the latest rejected (there is at most one
 * active account per currency). Only the masked label leaves the database.
 */
export const findPayoutBank = async (db: Db, accountId: string, currency: Currency): Promise<PayoutBank | null> =>
  (await db.one<PayoutBank>(
    `SELECT id, label, status, rejection_reason AS "rejectionReason" FROM bank_accounts WHERE account_id = ? AND currency = ? AND deleted_at IS NULL
      ORDER BY CASE status WHEN 'approved' THEN 0 WHEN 'in_review' THEN 1 ELSE 2 END, created_at DESC, id DESC LIMIT 1`,
    accountId,
    currency,
  )) ?? null;
/** A live payout may only go to an APPROVED payout account. */
export const isPayoutBankApproved = (b: PayoutBank | null): b is PayoutBank => b?.status === 'approved';

// ── enforcement (used by POST /api/payouts, in this order; the password step-up sits between the second and third) ──
export const assertIdentityVerified = (a: PayoutPrincipal): void => assertModeAllowed(a.account.kyc_status, 'live');
export function assertTwoStepEnabled(a: PayoutPrincipal): void {
  if (!isTwoStepEnabled(a)) throw new AppError('forbidden', 'Turn on two-factor authentication before sending live payouts.', 403);
}
export async function requirePayoutBank(db: Db, accountId: string, currency: Currency): Promise<PayoutBank> {
  const bank = await findPayoutBank(db, accountId, currency);
  if (!bank) throw Errors.conflict(`Add a ${currency} payout account in Settings > Payouts before requesting a ${currency} payout.`);
  if (bank.status === 'in_review')
    throw new AppError(
      'payout_account_not_approved',
      `Your ${currency} payout account is still in review. Live ${currency} payouts unlock once it is approved.`,
      409,
    );
  if (bank.status === 'rejected')
    throw new AppError(
      'payout_account_not_approved',
      `Your ${currency} payout account was not approved${bank.rejectionReason ? `: ${bank.rejectionReason}` : ''}. Add a different account in Settings > Payouts.`,
      409,
    );
  return bank;
}

// ── readiness (advisory) ────────────────────────────────────────────────────
export async function payoutReadiness(db: Db, a: PayoutPrincipal, mode: Mode, currency: Currency): Promise<PayoutReadinessDto> {
  const live = mode === 'live';
  const bank = live ? await findPayoutBank(db, a.account.id, currency) : null;
  const met: Record<PayoutRequirementId, boolean> = {
    identity: isIdentityVerified(a),
    two_step: isTwoStepEnabled(a),
    bank_account: isPayoutBankApproved(bank),
  };
  const requirements: PayoutRequirementDto[] = PAYOUT_REQUIREMENT_IDS.map((id) => ({
    id,
    required: live,
    met: !live || met[id],
  }));
  return { mode, currency, canPayout: requirements.every((r) => r.met), requirements, bankAccount: bank };
}
