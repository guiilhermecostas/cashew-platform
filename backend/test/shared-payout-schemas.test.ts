import { describe, expect, it } from 'vitest';
import {
  PayoutAccountSchema,
  ERROR_CODES,
  PayoutAccountConfirmSchema,
  PayoutAccountRejectSchema,
  PayoutAccountRemoveSchema,
  PayoutAccountRequestBodySchema,
  PayoutReadinessSchema,
} from '@cashew/shared';
import { ETH_WALLET, SOL_WALLET, TRON_WALLET } from './helpers.js';

/** The payout-account contract in shared (the API validates with it, the web app derives its types from it). */
describe('payout account schemas', () => {
  it('confirm: exactly two 6-digit codes, nothing else (strict), surrounding spaces are tolerated', () => {
    const ok = { emailCode: '123456', totpCode: '000123' };
    expect(PayoutAccountConfirmSchema.parse({ emailCode: ' 123456 ', totpCode: '000123' })).toEqual(ok);
    for (const bad of [
      {},
      { emailCode: '123456' },
      { totpCode: '123456' },
      { ...ok, extra: true },
      { ...ok, emailCode: '12345' },
      { ...ok, totpCode: '1234567' },
      { ...ok, emailCode: '12 456' },
      { ...ok, totpCode: 'abcdef' },
      { ...ok, emailCode: 123456 },
    ]) {
      expect(PayoutAccountConfirmSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('remove / reject: strict bodies', () => {
    expect(PayoutAccountRemoveSchema.safeParse({ totpCode: '123456' }).success).toBe(true);
    expect(PayoutAccountRemoveSchema.safeParse({ totpCode: '123456', x: 1 }).success).toBe(false);
    expect(PayoutAccountRemoveSchema.safeParse({}).success).toBe(false);
    expect(PayoutAccountRejectSchema.safeParse({}).success).toBe(true);
    expect(PayoutAccountRejectSchema.safeParse({ reason: 'x'.repeat(301) }).success).toBe(false);
    expect(PayoutAccountRejectSchema.safeParse({ reason: 'ok', status: 'approved' }).success).toBe(false);
  });

  it('the request body is a validated wallet (network, address, name), the same for the wizard and for Settings', () => {
    for (const w of [TRON_WALLET, ETH_WALLET, SOL_WALLET])
      expect(PayoutAccountRequestBodySchema.safeParse(w).success, w.network).toBe(true);
    expect(PayoutAccountRequestBodySchema.safeParse({ ...TRON_WALLET, address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u' }).success).toBe(false); // checksum
    expect(PayoutAccountRequestBodySchema.safeParse({ ...ETH_WALLET, network: 'tron' }).success).toBe(false); // the address does not belong to the network
    expect(PayoutAccountRequestBodySchema.safeParse({ ...TRON_WALLET, status: 'approved' }).success).toBe(false); // mass assignment
    expect(PayoutAccountRequestBodySchema.safeParse({ ...TRON_WALLET, network: 'bitcoin' }).success).toBe(false);
    expect(PayoutAccountRequestBodySchema.safeParse({ ...TRON_WALLET, currency: 'USD' }).success).toBe(false);
    // the parsed address is canonical
    expect(PayoutAccountRequestBodySchema.parse({ ...ETH_WALLET, address: ` ${ETH_WALLET.address} ` }).address).toBe(
      ETH_WALLET.address.toLowerCase(),
    );
  });

  it('accounts carry a status; readiness exposes the wallets and the new error codes exist', () => {
    const acct = {
      id: 'bank_1',
      network: 'tron',
      name: 'Main wallet',
      label: 'Tron (TRC20) · TR7NHq…Lj6t',
      status: 'in_review',
      rejectionReason: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    expect(PayoutAccountSchema.safeParse(acct).success).toBe(true);
    expect(PayoutAccountSchema.safeParse({ ...acct, status: 'pending' }).success).toBe(false);
    expect(PayoutAccountSchema.safeParse({ ...acct, network: 'bitcoin' }).success).toBe(false);
    const readiness = {
      mode: 'live',
      canPayout: false,
      requirements: [{ id: 'payout_account', required: true, met: false }],
      payoutAccounts: [{ ...acct, status: 'rejected', rejectionReason: 'No' }],
    };
    expect(PayoutReadinessSchema.safeParse(readiness).success).toBe(true);
    expect(PayoutReadinessSchema.safeParse({ ...readiness, payoutAccounts: [{ id: 'b', label: 'L' }] }).success).toBe(false);
    for (const code of [
      'payout_account_exists',
      'payout_account_limit',
      'payout_account_not_approved',
      'fx_rate_unavailable',
      'withdrawals_paused',
      'wallet_cooling_off',
      'withdrawal_limit_exceeded',
      'idempotency_conflict',
      'request_expired',
      'mfa_required',
    ])
      expect(ERROR_CODES).toContain(code);
  });
});
