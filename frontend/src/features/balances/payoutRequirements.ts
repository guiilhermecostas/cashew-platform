import type { PayoutAccountDto, PayoutRequirementDto, PayoutRequirementId } from '@cashew/shared';

/** Where each unmet live-withdrawal requirement is fixed. The checklist and the API-error fallback banners use the same table. */
export const REQUIREMENT_FIX: Record<PayoutRequirementId, { to: string; label: string }> = {
  identity: { to: '/onboarding', label: 'Verify identity' },
  two_step: { to: '/settings?tab=security', label: 'Turn on' },
  payout_account: { to: '/settings?tab=payouts', label: 'Add wallet' },
};

/** The wallet the checklist talks about: the approved one, else one in review, else the latest rejected (there may be several wallets). */
export function leadWallet(accounts: readonly PayoutAccountDto[] | undefined): PayoutAccountDto | undefined {
  const list = accounts ?? [];
  return (
    list.find((a) => a.status === 'approved') ??
    list.find((a) => a.status === 'in_review') ??
    [...list].reverse().find((a) => a.status === 'rejected')
  );
}

/** The fix for a requirement in its current state: a wallet that is only waiting for review needs no action, just a place to look. */
export function requirementFix(id: PayoutRequirementId, accounts: readonly PayoutAccountDto[] | undefined): { to: string; label: string } {
  if (id === 'payout_account' && leadWallet(accounts)?.status === 'in_review')
    return { ...REQUIREMENT_FIX.payout_account, label: 'View status' };
  return REQUIREMENT_FIX[id];
}

/** The checklist line for a requirement, in the state it is in. */
export function requirementLabel(id: PayoutRequirementId, met: boolean, accounts?: readonly PayoutAccountDto[]): string {
  const lead = leadWallet(accounts);
  switch (id) {
    case 'identity':
      return met ? 'Identity verified' : 'Verify your identity';
    case 'two_step':
      return met ? 'Two-factor authentication is on' : 'Turn on two-factor authentication';
    case 'payout_account':
      if (met) return `Approved wallet${lead ? ` · ${lead.label}` : ''}`;
      if (lead?.status === 'in_review') return 'Your wallet is in review';
      if (lead?.status === 'rejected') return 'Your wallet was not approved';
      return 'Add a payout wallet';
  }
}

/** Why submit is disabled while the checklist is incomplete; undefined when nothing blocks the withdrawal. */
export function blockedReason(
  requirements: readonly PayoutRequirementDto[],
  accounts: readonly PayoutAccountDto[] | undefined,
): string | undefined {
  const open = requirements.filter((r) => r.required && !r.met);
  if (open.length === 0) return undefined;
  if (open.length === 1 && open[0]!.id === 'payout_account' && leadWallet(accounts)?.status === 'in_review')
    return 'Live withdrawals unlock once your wallet is approved. We will email you.';
  return open.length === 1
    ? 'Complete the step above to withdraw in live mode.'
    : `Complete the ${open.length} steps above to withdraw in live mode.`;
}
