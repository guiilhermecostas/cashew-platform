import { describe, expect, it } from 'vitest';
import {
  CreatePaymentSessionRequestSchema,
  MBWAY_TEST_NUMBERS,
  MBWAY_VAT_RATE_BPS,
  MbwayCustomerSchema,
  effectiveSchedule,
  maskPtMobile,
  mbwayScenarioFor,
  mbwayVat,
  normalizeNif,
  normalizePtMobile,
} from '@cashew/shared';

describe('MB WAY VAT: 23% added on top of the base amount, half a cent rounds up', () => {
  it('matches the documented examples', () => {
    expect(mbwayVat(10_000)).toEqual({ vat: 2_300, total: 12_300 }); // €100.00 → €123.00
    expect(mbwayVat(1_000)).toEqual({ vat: 230, total: 1_230 }); // €10.00 → €12.30
    expect(mbwayVat(4_999)).toEqual({ vat: 1_150, total: 6_149 }); // 1149.77 → 1150: €49.99 → €61.49
  });
  it('rounds half a cent UP and keeps total = base + VAT for every amount tried', () => {
    expect(mbwayVat(50)).toEqual({ vat: 12, total: 62 }); // 11.5 → 12
    expect(mbwayVat(2)).toEqual({ vat: 0, total: 2 }); // 0.46 → 0
    expect(mbwayVat(3)).toEqual({ vat: 1, total: 4 }); // 0.69 → 1
    for (const base of [1, 7, 99, 100, 101, 333, 12_345, 99_999_999]) {
      const { vat, total } = mbwayVat(base);
      expect(total).toBe(base + vat);
      expect(Math.abs(vat - (base * MBWAY_VAT_RATE_BPS) / 10_000)).toBeLessThanOrEqual(0.5);
    }
  });
  it('is exact for the largest charge (no floating point error)', () => {
    expect(mbwayVat(99_999_999)).toEqual({ vat: 23_000_000, total: 122_999_999 });
  });
});

describe('Portuguese mobile numbers', () => {
  it('accepts the usual ways to write one and normalises to +351XXXXXXXXX', () => {
    for (const v of ['912345678', '+351912345678', '00351912345678', '+351 912 345 678', '912-345-678', '(91) 234 5678', ' 936543210 '])
      expect(normalizePtMobile(v), v).toMatch(/^\+3519[1236]\d{7}$/);
    expect(normalizePtMobile('+351 912 345 678')).toBe('+351912345678');
  });
  it('refuses landlines, other networks, other countries and junk', () => {
    for (const v of [
      '212345678',
      '812345678',
      '942345678',
      '9123456',
      '91234567890',
      '+34912345678',
      '+351812345678',
      'abc',
      '',
      '9123456a8',
      '+351 +351912345678',
    ])
      expect(normalizePtMobile(v), v).toBeNull();
  });
  it('masks all but the first two digits and the last two', () => {
    expect(maskPtMobile('+351912345678')).toBe('+351 91•••••78');
    expect(maskPtMobile('+351912345678')).not.toContain('2345');
  });
});

describe('Portuguese NIF (9 digits, known prefix, modulo-11 check digit)', () => {
  it('accepts valid numbers, with spaces, dashes and a PT prefix', () => {
    for (const v of ['123456789', ' 123 456 789 ', 'PT123456789', 'pt 123-456-789']) expect(normalizeNif(v), v).toBe('123456789');
    expect(normalizeNif('999999990')).toBe('999999990');
    expect(normalizeNif('501442600')).toBe('501442600');
  });
  it('refuses a wrong check digit, an unknown prefix, a wrong length and non-digits', () => {
    for (const v of [
      '123456780',
      '123456788',
      '423456789',
      '023456789',
      '12345678',
      '1234567890',
      '12345678a',
      '',
      '000000000',
      '444444444',
    ])
      expect(normalizeNif(v), v).toBeNull();
  });
  it('the customer schema returns normalised values and explains what is wrong', () => {
    expect(MbwayCustomerSchema.parse({ name: ' Rita Almeida ', phone: '912 345 678', taxId: 'PT123456789' })).toEqual({
      name: 'Rita Almeida',
      phone: '+351912345678',
      taxId: '123456789',
    });
    const bad = MbwayCustomerSchema.safeParse({ name: 'R', phone: '812345678', taxId: '123456780', extra: 1 });
    expect(bad.success).toBe(false);
  });
});

describe('the test numbers', () => {
  it('are valid Portuguese mobiles with distinct scenarios, and the others fall back to approval', () => {
    for (const t of MBWAY_TEST_NUMBERS) {
      expect(normalizePtMobile(t.phone), t.phone).toBe(`+351${t.phone}`);
      expect(mbwayScenarioFor(`+351${t.phone}`)).toBe(t.scenario);
    }
    expect(new Set(MBWAY_TEST_NUMBERS.map((t) => t.scenario)).size).toBe(MBWAY_TEST_NUMBERS.length);
    expect(mbwayScenarioFor('+351912345678')).toBe('approved');
  });
});

describe('the create-payment request with MB WAY', () => {
  const base = { amount: 10_000, currency: 'eur' };
  const customer = { name: 'Rita Almeida', phone: '912345678', taxId: '123456789' };
  it('is unchanged for cards and accepts mbway only with EUR and a customer', () => {
    expect(CreatePaymentSessionRequestSchema.safeParse({ amount: 5000, currency: 'usd' }).success).toBe(true);
    expect(CreatePaymentSessionRequestSchema.safeParse({ ...base, paymentMethod: 'mbway', customer }).success).toBe(true);
    expect(CreatePaymentSessionRequestSchema.safeParse({ ...base, paymentMethods: ['card', 'mbway'] }).success).toBe(true);
    expect(CreatePaymentSessionRequestSchema.safeParse({ ...base, paymentMethods: ['card', 'mbway'], customer }).success).toBe(true);
  });
  it('refuses USD, a missing customer, both fields at once, duplicates, a customer without MB WAY, and unknown keys', () => {
    const no = (b: Record<string, unknown>) =>
      expect(CreatePaymentSessionRequestSchema.safeParse(b).success, JSON.stringify(b)).toBe(false);
    no({ ...base, currency: 'usd', paymentMethod: 'mbway', customer });
    no({ ...base, currency: 'usd', paymentMethods: ['card', 'mbway'] });
    no({ ...base, paymentMethod: 'mbway' });
    no({ ...base, paymentMethod: 'mbway', paymentMethods: ['mbway'], customer });
    no({ ...base, paymentMethods: ['mbway', 'mbway'] });
    no({ ...base, paymentMethods: [] });
    no({ ...base, customer });
    no({ ...base, paymentMethod: 'paypal' });
    no({ ...base, paymentMethod: 'mbway', customer: { ...customer, extra: 1 } });
  });
});

describe('the fee schedule lists MB WAY for EUR only', () => {
  it('has exactly one MB WAY row, in EUR, one payment', () => {
    const rows = effectiveSchedule([]).filter((r) => r.method === 'mbway');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ currency: 'EUR', installments: 1 });
  });
});
