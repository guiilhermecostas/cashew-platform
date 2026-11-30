import type { Mode, PayoutRequirementId } from '@cashew/shared';
import { t } from '../../i18n';
import { isApiError } from '../../lib/api';
import { REQUIREMENT_FIX } from './payoutRequirements';

export type PayoutFailure =
  | { kind: 'reauth' }
  | { kind: 'field'; field: 'amount' | 'totpCode'; message: string }
  /** `requirement`: the unmet live-withdrawal requirement behind the failure (the dialog refreshes its checklist). */
  | { kind: 'banner'; message: string; action?: { to: string; label: string }; requirement?: PayoutRequirementId; refreshTerms?: boolean };

/** Maps an API failure of POST /api/payouts (or its cancel) to what the dialog should do about it. */
export function classifyPayoutError(err: unknown, mode: Mode): PayoutFailure {
  if (!isApiError(err)) return { kind: 'banner', message: t('Something went wrong. Please try again.') };
  if (err.code === 'recent_auth_required') return { kind: 'reauth' };
  if (err.code === 'code_invalid')
    return { kind: 'field', field: 'totpCode', message: t('That code is not correct. Wait for a new code in your app and try again.') };
  if (err.code === 'validation_error' && err.fields?.totpCode) return { kind: 'field', field: 'totpCode', message: err.fields.totpCode };
  if (err.code === 'account_locked' || err.code === 'rate_limited') return { kind: 'banner', message: err.message };
  if (err.code === 'insufficient_funds')
    return { kind: 'field', field: 'amount', message: t('Your available balance changed. Check the amount and try again.') };
  if ((err.code === 'validation_error' || err.code === 'withdrawal_limit_exceeded') && err.fields?.amount)
    return { kind: 'field', field: 'amount', message: err.fields.amount };
  if (
    err.code === 'withdrawal_limit_exceeded' ||
    err.code === 'withdrawals_paused' ||
    err.code === 'wallet_cooling_off' ||
    err.code === 'pix_key_cooling_off'
  )
    return { kind: 'banner', message: err.message, refreshTerms: true };
  // Pix withdrawals (ADR-0034): the server says exactly what happened; nothing was sent
  if (err.code === 'duplicate_payout' || err.code === 'pix_velocity_exceeded') return { kind: 'banner', message: err.message };
  if (err.code === 'fx_rate_unavailable') return { kind: 'banner', message: err.message, refreshTerms: true };
  if (err.code === 'conflict' && /fee (or the exchange rate )?changed/i.test(err.sourceMessage))
    return { kind: 'banner', message: err.message, refreshTerms: true };
  if (err.code === 'idempotency_conflict')
    return { kind: 'banner', message: t('This request was already used for something else. Close the window and try again.') };
  if (err.code === 'live_mode_unavailable' || err.code === 'kyc_required') {
    return {
      kind: 'banner',
      message: t('Verify your identity to withdraw in live mode.'),
      action: REQUIREMENT_FIX.identity,
      requirement: 'identity',
    };
  }
  if (err.code === 'email_not_verified') return { kind: 'banner', message: err.message };
  if (err.status === 403 && (err.code === 'forbidden' || err.code === 'mfa_required')) {
    return {
      kind: 'banner',
      message: t('Live withdrawals need two-factor authentication. Turn it on in Settings, then try again.'),
      action: { ...REQUIREMENT_FIX.two_step, label: t('Open security settings') },
      requirement: 'two_step',
    };
  }
  if ((err.code === 'conflict' || err.code === 'payout_account_not_approved' || err.code === 'not_found') && mode === 'live') {
    return {
      kind: 'banner',
      message:
        err.code === 'payout_account_not_approved'
          ? err.message
          : t('Choose an approved payout wallet. Add one in Settings if you have none.'),
      action: REQUIREMENT_FIX.payout_account,
      requirement: 'payout_account',
    };
  }
  return { kind: 'banner', message: err.message };
}
