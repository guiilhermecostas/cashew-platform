import type { Currency, PayoutReadinessDto, PayoutRequirementDto, PayoutRequirementId } from '@cashew/shared';

type Bank = PayoutReadinessDto['bankAccount'];

/** Where each unmet live-payout requirement is fixed. The checklist and the API-error fallback banners use the same table. */
export const REQUIREMENT_FIX: Record<PayoutRequirementId, { to: string; label: string }> = {
  identity: { to: '/onboarding', label: 'Verify identity' },
  two_step: { to: '/settings?tab=security', label: 'Turn on' },
  bank_account: { to: '/settings?tab=payouts', label: 'Add payout account' },
};

/** The fix for a requirement in its current state: an account that is only waiting for review needs no action, just a place to look. */
export function requirementFix(id: PayoutRequirementId, bank: Bank | undefined): { to: string; label: string } {
  if (id === 'bank_account' && bank?.status === 'in_review') return { ...REQUIREMENT_FIX.bank_account, label: 'View status' };
  return REQUIREMENT_FIX[id];
}

/** The checklist line for a requirement, in the state it is in. */
export function requirementLabel(id: PayoutRequirementId, met: boolean, currency: Currency, bank?: Bank): string {
  switch (id) {
    case 'identity':
      return met ? 'Identity verified' : 'Verify your identity';
    case 'two_step':
      return met ? 'Two-factor authentication is on' : 'Turn on two-factor authentication';
    case 'bank_account':
      if (met) return `${currency} payout account${bank ? ` · ${bank.label}` : ''}`;
      if (bank?.status === 'in_review') return `Your ${currency} payout account is in review`;
      if (bank?.status === 'rejected') return `Your ${currency} payout account was not approved`;
      return `Add a ${currency} payout account`;
  }
}

/** Why submit is disabled while the checklist is incomplete; undefined when nothing blocks the payout. */
export function blockedReason(
  requirements: readonly PayoutRequirementDto[],
  bank: Bank | undefined,
  currency: Currency,
): string | undefined {
  const open = requirements.filter((r) => r.required && !r.met);
  if (open.length === 0) return undefined;
  if (open.length === 1 && open[0]!.id === 'bank_account' && bank?.status === 'in_review')
    return `Live ${currency} payouts unlock once your payout account is approved. We will email you.`;
  return open.length === 1
    ? 'Complete the step above to create a live payout.'
    : `Complete the ${open.length} steps above to create a live payout.`;
}
