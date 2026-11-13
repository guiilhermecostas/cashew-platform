import type { Mode, PayoutRequirementId } from '@cashew/shared';
import { isApiError } from '../../lib/api';
import { REQUIREMENT_FIX } from './payoutRequirements';

export type PayoutFailure =
  | { kind: 'reauth' }
  | { kind: 'field'; message: string }
  /** `requirement`: the unmet live-payout requirement behind the failure (the dialog refreshes its checklist). */
  | { kind: 'banner'; message: string; action?: { to: string; label: string }; requirement?: PayoutRequirementId };

/** Maps an API failure of POST /api/payouts to what the dialog should do about it. */
export function classifyPayoutError(err: unknown, mode: Mode): PayoutFailure {
  if (!isApiError(err)) return { kind: 'banner', message: 'Something went wrong. Please try again.' };
  if (err.code === 'recent_auth_required') return { kind: 'reauth' };
  if (err.code === 'insufficient_funds')
    return { kind: 'field', message: 'Your available balance changed. Check the amount and try again.' };
  if (err.code === 'validation_error' && err.fields?.amount) return { kind: 'field', message: err.fields.amount };
  if (err.code === 'live_mode_unavailable' || err.code === 'kyc_required') {
    return {
      kind: 'banner',
      message: 'Verify your identity to pay out in live mode.',
      action: REQUIREMENT_FIX.identity,
      requirement: 'identity',
    };
  }
  if (err.status === 403 && (err.code === 'forbidden' || err.code === 'mfa_required')) {
    return {
      kind: 'banner',
      message: 'Live payouts need two-factor authentication. Turn it on in Settings, then try again.',
      action: { ...REQUIREMENT_FIX.two_step, label: 'Open security settings' },
      requirement: 'two_step',
    };
  }
  if ((err.code === 'conflict' || err.code === 'payout_account_not_approved') && mode === 'live') {
    return {
      kind: 'banner',
      message: err.code === 'payout_account_not_approved' ? err.message : 'Add a payout account in this currency to receive live payouts.',
      action: REQUIREMENT_FIX.bank_account,
      requirement: 'bank_account',
    };
  }
  return { kind: 'banner', message: err.message };
}
