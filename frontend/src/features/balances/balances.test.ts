import { ApiError } from '../../lib/api';
import { orderBalances } from './api';
import { classifyPayoutError } from './payoutErrors';
import { blockedReason, leadWallet, requirementFix, requirementLabel, REQUIREMENT_FIX } from './payoutRequirements';
import { validateWithdrawalAmount } from './payoutValidation';

const MIN = 10_000;

describe('validateWithdrawalAmount', () => {
  it('accepts from the minimum up to the available balance, on integer minor units', () => {
    expect(validateWithdrawalAmount('100.00', 50_000, 'USD', MIN)).toEqual({ ok: true, minor: 10_000 });
    expect(validateWithdrawalAmount('500', 50_000, 'USD', MIN)).toEqual({ ok: true, minor: 50_000 });
    expect(validateWithdrawalAmount('250.5', 50_000, 'EUR', MIN)).toEqual({ ok: true, minor: 25_050 });
  });
  it('rejects below the minimum of the balance own currency, naming it', () => {
    const usd = validateWithdrawalAmount('99.99', 50_000, 'USD', MIN);
    expect(usd.ok === false && usd.message).toBe('The minimum withdrawal is US$100.00.');
    const eur = validateWithdrawalAmount('5', 50_000, 'EUR', MIN);
    expect(eur.ok === false && eur.message).toBe('The minimum withdrawal is €100.00.');
    expect(validateWithdrawalAmount('0.1', 50_000, 'USD', MIN).ok).toBe(false);
  });
  it('follows the minimum the platform sets', () => {
    expect(validateWithdrawalAmount('150', 50_000, 'USD', 20_000).ok).toBe(false);
    expect(validateWithdrawalAmount('200', 50_000, 'USD', 20_000).ok).toBe(true);
  });
  it('rejects more than available (no float drift)', () => {
    const r = validateWithdrawalAmount('500.01', 50_000, 'USD', MIN);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.message).toContain('at most US$500.00');
  });
  it('rejects empty, malformed, negative and a balance below the minimum', () => {
    expect(validateWithdrawalAmount('', 50_000, 'USD', MIN).ok).toBe(false);
    expect(validateWithdrawalAmount('12.345', 50_000, 'USD', MIN).ok).toBe(false);
    expect(validateWithdrawalAmount('-1', 50_000, 'USD', MIN).ok).toBe(false);
    const low = validateWithdrawalAmount('100', 9_000, 'USD', MIN);
    expect(low.ok === false && low.message).toMatch(/below the minimum/);
    expect(validateWithdrawalAmount('100', -500, 'USD', MIN).ok).toBe(false);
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
      requirement: 'payout_account',
    });
    expect(classifyPayoutError(err(409, 'conflict'), 'test')).toEqual({ kind: 'banner', message: 'server message' }); // test withdrawals have no wallet to add
    expect(classifyPayoutError(err(500, 'internal_error'), 'test')).toEqual({ kind: 'banner', message: 'server message' });
    expect(classifyPayoutError(new Error('x'), 'test').kind).toBe('banner');
  });
});

describe('orderBalances', () => {
  it('always returns USD, EUR then BRL, zero-filling missing currencies', () => {
    expect(orderBalances([{ currency: 'EUR', available: 5, pending: 1 }])).toEqual([
      { currency: 'USD', available: 0, pending: 0 },
      { currency: 'EUR', available: 5, pending: 1 },
      { currency: 'BRL', available: 0, pending: 0 },
    ]);
  });
});

describe('payout requirements copy', () => {
  const wallet = (status: 'in_review' | 'approved' | 'rejected') => ({
    id: 'bank_1',
    network: 'tron' as const,
    name: 'Main wallet',
    label: 'Tron (TRC20) · TXyz12…9aBc',
    status,
    rejectionReason: status === 'rejected' ? 'No' : null,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  it('labels each requirement in both states', () => {
    expect(requirementLabel('identity', true)).toBe('Identity verified');
    expect(requirementLabel('two_step', false)).toBe('Turn on two-factor authentication');
    expect(requirementLabel('payout_account', true, [wallet('approved')])).toBe('Approved wallet · Tron (TRC20) · TXyz12…9aBc');
    expect(requirementLabel('payout_account', false, [])).toBe('Add a payout wallet');
    expect(requirementLabel('payout_account', false, [wallet('in_review')])).toBe('Your wallet is in review');
    expect(requirementLabel('payout_account', false, [wallet('rejected')])).toBe('Your wallet was not approved');
    expect(requirementFix('payout_account', [wallet('in_review')])).toEqual({ to: '/settings?tab=payouts', label: 'View status' });
    expect(requirementFix('payout_account', []).label).toBe('Add wallet');
  });
  it('talks about the approved wallet first, then one in review, then the latest rejected', () => {
    expect(leadWallet(undefined)).toBeUndefined();
    expect(leadWallet([wallet('rejected'), wallet('in_review')])?.status).toBe('in_review');
    expect(leadWallet([wallet('in_review'), wallet('approved')])?.status).toBe('approved');
  });
  it('sends every requirement to the page that fixes it', () => {
    expect(Object.fromEntries(Object.entries(REQUIREMENT_FIX).map(([k, v]) => [k, v.to]))).toEqual({
      identity: '/onboarding',
      two_step: '/settings?tab=security',
      payout_account: '/settings?tab=payouts',
    });
  });
  it('explains why submit is disabled, only when something required is unmet', () => {
    const r = (met: [boolean, boolean, boolean], required = true) =>
      (['identity', 'two_step', 'payout_account'] as const).map((id, i) => ({ id, required, met: met[i]! }));
    expect(blockedReason(r([true, true, true]), [])).toBeUndefined();
    expect(blockedReason(r([true, false, true]), [])).toBe('Complete the step above to withdraw in live mode.');
    expect(blockedReason(r([true, false, false]), [])).toBe('Complete the 2 steps above to withdraw in live mode.');
    expect(blockedReason(r([false, false, false], false), [])).toBeUndefined(); // not required (test mode)
    expect(blockedReason(r([true, true, false]), [wallet('in_review')])).toBe(
      'Live withdrawals unlock once your wallet is approved. We will email you.',
    );
  });
});
