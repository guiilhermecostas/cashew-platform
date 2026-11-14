import {
  PAYOUT_REQUIREMENT_IDS,
  type Mode,
  type PayoutReadinessDto,
  type PayoutRequirementDto,
  type PayoutRequirementId,
} from '@cashew/shared';
import type { Db } from '../../db/client.js';
import { AppError } from '../../lib/errors.js';
import type { AccountRow, UserRow } from '../../lib/session.js';
import { listPayoutAccounts } from '../payout-accounts/accounts.js';
import { assertModeAllowed } from './payments.js';

/**
 * The single source of truth for what a LIVE withdrawal needs besides funds. `POST /api/payouts` enforces the identity and two-step gates (the
 * `assert*` functions; the wallet is checked by `createPayout` inside its transaction) and `GET /api/payouts/readiness` reports all three (the
 * predicates), so the two can never drift apart. Test withdrawals need none of them.
 */
export interface PayoutPrincipal {
  account: Pick<AccountRow, 'id' | 'kyc_status'>;
  user: Pick<UserRow, 'mfa_enabled_at'>;
}

// ── predicates ──────────────────────────────────────────────────────────────
export const isIdentityVerified = (a: PayoutPrincipal): boolean => a.account.kyc_status === 'approved';
export const isTwoStepEnabled = (a: PayoutPrincipal): boolean => !!a.user.mfa_enabled_at;

// ── enforcement (used by POST /api/payouts, in this order; the password step-up sits between the second and the wallet check) ──
export const assertIdentityVerified = (a: PayoutPrincipal): void => assertModeAllowed(a.account.kyc_status, 'live');
export function assertTwoStepEnabled(a: PayoutPrincipal): void {
  if (!isTwoStepEnabled(a))
    throw new AppError('forbidden', 'Turn on two-factor authentication in Settings > Security before sending live withdrawals.', 403);
}

// ── readiness (advisory) ────────────────────────────────────────────────────
export async function payoutReadiness(db: Db, a: PayoutPrincipal, mode: Mode): Promise<PayoutReadinessDto> {
  const live = mode === 'live';
  const payoutAccounts = live ? await listPayoutAccounts(db, a.account.id) : [];
  const met: Record<PayoutRequirementId, boolean> = {
    identity: isIdentityVerified(a),
    two_step: isTwoStepEnabled(a),
    payout_account: payoutAccounts.some((w) => w.status === 'approved'),
  };
  const requirements: PayoutRequirementDto[] = PAYOUT_REQUIREMENT_IDS.map((id) => ({ id, required: live, met: !live || met[id] }));
  return { mode, canPayout: requirements.every((r) => r.met), requirements, payoutAccounts };
}
