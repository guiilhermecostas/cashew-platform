import { describe, expect, it } from 'vitest';
import {
  BankAccountSchema,
  ERROR_CODES,
  PayoutAccountConfirmSchema,
  PayoutAccountRejectSchema,
  PayoutAccountRemoveSchema,
  PayoutAccountRequestBodySchema,
  PayoutReadinessSchema,
} from '@cashew/shared';
import { EUR_BANK, USD_BANK } from './helpers.js';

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

  it('the request body is the very same validated bank form as the verification wizard (checksums included)', () => {
    expect(PayoutAccountRequestBodySchema.safeParse(USD_BANK).success).toBe(true);
    expect(PayoutAccountRequestBodySchema.safeParse(EUR_BANK).success).toBe(true);
    expect(PayoutAccountRequestBodySchema.safeParse({ ...USD_BANK, routingNumber: '123456789' }).success).toBe(false);
    expect(PayoutAccountRequestBodySchema.safeParse({ ...EUR_BANK, iban: 'DE00 3704 0044 0532 0130 00' }).success).toBe(false);
    expect(PayoutAccountRequestBodySchema.safeParse({ ...USD_BANK, status: 'approved' }).success).toBe(false); // mass assignment
    expect(PayoutAccountRequestBodySchema.safeParse({ ...USD_BANK, currency: 'GBP' }).success).toBe(false);
  });

  it('accounts carry a status; readiness exposes the account state and the new error codes exist', () => {
    const acct = {
      id: 'bank_1',
      currency: 'USD',
      accountHolder: 'A',
      label: 'Account •••• 1',
      status: 'in_review',
      rejectionReason: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    expect(BankAccountSchema.safeParse(acct).success).toBe(true);
    expect(BankAccountSchema.safeParse({ ...acct, status: 'pending' }).success).toBe(false);
    const readiness = {
      mode: 'live',
      currency: 'USD',
      canPayout: false,
      requirements: [{ id: 'bank_account', required: true, met: false }],
      bankAccount: { id: 'bank_1', label: 'L', status: 'rejected', rejectionReason: 'No' },
    };
    expect(PayoutReadinessSchema.safeParse(readiness).success).toBe(true);
    expect(PayoutReadinessSchema.safeParse({ ...readiness, bankAccount: { id: 'b', label: 'L' } }).success).toBe(false);
    for (const code of ['payout_account_exists', 'payout_account_not_approved', 'request_expired', 'mfa_required'])
      expect(ERROR_CODES).toContain(code);
  });
});
