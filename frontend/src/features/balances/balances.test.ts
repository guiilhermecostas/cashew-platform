import { ApiError } from '../../lib/api';
import { orderBalances } from './api';
import { classifyPayoutError } from './payoutErrors';
import { blockedReason, requirementFix, requirementLabel, REQUIREMENT_FIX } from './payoutRequirements';
import { validatePayoutAmount } from './payoutValidation';

describe('validatePayoutAmount', () => {
  it('accepts up to the available balance, on integer minor units', () => {
    expect(validatePayoutAmount('100.00', 10_000)).toEqual({ ok: true, minor: 10_000 });
    expect(validatePayoutAmount('0.1', 10_000).ok).toBe(false);
    expect(validatePayoutAmount('1', 10_000)).toEqual({ ok: true, minor: 100 });
  });
  it('rejects more than available (no float drift)', () => {
    const r = validatePayoutAmount('100.01', 10_000);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.message).toContain('at most 100.00');
  });
  it('rejects empty, malformed, below minimum and negative balance', () => {
    expect(validatePayoutAmount('', 10_000).ok).toBe(false);
    expect(validatePayoutAmount('12.345', 10_000).ok).toBe(false);
    expect(validatePayoutAmount('-1', 10_000).ok).toBe(false);
    expect(validatePayoutAmount('0.99', 10_000).ok).toBe(false);
    const none = validatePayoutAmount('5', -500);
    expect(none.ok).toBe(false);
    expect(none.ok === false && none.message).toMatch(/no available balance/);
  });
});

describe('classifyPayoutError', () => {
  const err = (status: number, code: ConstructorParameters<typeof ApiError>[1]) => new ApiError(status, code, 'server message');
  it('routes each failure to the right UI', () => {
    expect(classifyPayoutError(err(403, 'recent_auth_required'), 'live')).toEqual({ kind: 'reauth' });
    expect(classifyPayoutError(err(409, 'insufficient_funds'), 'test').kind).toBe('field');
    // every unmet requirement points to the same place as the checklist (and says which requirement it is)
    expect(classifyPayoutError(err(403, 'forbidden'), 'live')).toMatchObject({
      kind: 'banner',
      action: { to: '/settings?tab=security' },
      requirement: 'two_step',
    });
    expect(classifyPayoutError(err(403, 'live_mode_unavailable'), 'live')).toMatchObject({
      action: { to: '/onboarding' },
      requirement: 'identity',
    });
    expect(classifyPayoutError(err(409, 'conflict'), 'live')).toMatchObject({
      action: { to: '/settings?tab=payouts' },
      requirement: 'bank_account',
    });
    expect(classifyPayoutError(err(409, 'conflict'), 'test')).toEqual({ kind: 'banner', message: 'server message' }); // test payouts have no bank account to add
    expect(classifyPayoutError(err(500, 'internal_error'), 'test')).toEqual({ kind: 'banner', message: 'server message' });
    expect(classifyPayoutError(new Error('x'), 'test').kind).toBe('banner');
  });
});

describe('orderBalances', () => {
  it('always returns USD then EUR, zero-filling missing currencies', () => {
    expect(orderBalances([{ currency: 'EUR', available: 5, pending: 1 }])).toEqual([
      { currency: 'USD', available: 0, pending: 0 },
      { currency: 'EUR', available: 5, pending: 1 },
    ]);
  });
});

describe('payout requirements copy', () => {
  it('labels each requirement in both states, with the currency', () => {
    expect(requirementLabel('identity', true, 'USD')).toBe('Identity verified');
    expect(requirementLabel('two_step', false, 'USD')).toBe('Turn on two-factor authentication');
    const bank = (status: 'in_review' | 'approved' | 'rejected') => ({
      id: 'bank_1',
      label: 'IBAN •••• 3000',
      status,
      rejectionReason: status === 'rejected' ? 'No' : null,
    });
    expect(requirementLabel('bank_account', true, 'EUR', bank('approved'))).toBe('EUR payout account · IBAN •••• 3000');
    expect(requirementLabel('bank_account', false, 'EUR', null)).toBe('Add a EUR payout account');
    expect(requirementLabel('bank_account', false, 'EUR', bank('in_review'))).toBe('Your EUR payout account is in review');
    expect(requirementLabel('bank_account', false, 'EUR', bank('rejected'))).toBe('Your EUR payout account was not approved');
    expect(requirementFix('bank_account', bank('in_review'))).toEqual({ to: '/settings?tab=payouts', label: 'View status' });
    expect(requirementFix('bank_account', null).label).toBe('Add payout account');
  });
  it('sends every requirement to the page that fixes it', () => {
    expect(Object.fromEntries(Object.entries(REQUIREMENT_FIX).map(([k, v]) => [k, v.to]))).toEqual({
      identity: '/onboarding',
      two_step: '/settings?tab=security',
      bank_account: '/settings?tab=payouts',
    });
  });
  it('explains why submit is disabled, only when something required is unmet', () => {
    const r = (met: [boolean, boolean, boolean], required = true) =>
      (['identity', 'two_step', 'bank_account'] as const).map((id, i) => ({ id, required, met: met[i]! }));
    expect(blockedReason(r([true, true, true]), null, 'USD')).toBeUndefined();
    expect(blockedReason(r([true, false, true]), null, 'USD')).toBe('Complete the step above to create a live payout.');
    expect(blockedReason(r([true, false, false]), null, 'USD')).toBe('Complete the 2 steps above to create a live payout.');
    expect(blockedReason(r([false, false, false], false), null, 'USD')).toBeUndefined(); // not required (test mode)
    const review = { id: 'b', label: 'L', status: 'in_review' as const, rejectionReason: null };
    expect(blockedReason(r([true, true, false]), review, 'EUR')).toBe(
      'Live EUR payouts unlock once your payout account is approved. We will email you.',
    );
  });
});
