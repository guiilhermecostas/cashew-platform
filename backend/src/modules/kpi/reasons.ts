import type { KpiDeclineReason } from '@cashew/shared';

/**
 * Maps a stored failure code (whatever the card network, issuer or processor called it) to a neutral reason for the merchant.
 * Unknown codes become "other": a raw code never reaches the dashboard.
 */
export function declineReason(code: string | null | undefined): KpiDeclineReason {
  const c = (code ?? '').toLowerCase();
  if (c === 'insufficient_funds') return 'insufficient_funds';
  if (c === 'expired_card' || c === 'expired') return 'expired_card';
  if (c === 'incorrect_cvc' || c === 'invalid_cvc') return 'incorrect_cvc';
  if (c === 'incorrect_number' || c === 'invalid_number') return 'incorrect_number';
  if (['fraudulent', 'stolen_card', 'lost_card', 'pickup_card', 'merchant_blacklist', 'security_violation'].includes(c))
    return 'suspected_fraud';
  if (['processing_error', 'try_again_later', 'issuer_not_available', 'reenter_transaction'].includes(c)) return 'processing_error';
  if (['card_declined', 'generic_decline', 'do_not_honor', 'call_issuer', 'card_not_supported', 'transaction_not_allowed'].includes(c))
    return 'declined';
  return 'other';
}
