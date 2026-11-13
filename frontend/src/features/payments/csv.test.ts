import type { PaymentDto } from '@cashew/shared';
import { escapeCsvCell, paymentsToCsv } from './csv';
import { minorToMajor } from './money';
import { validateTestPaymentAmount } from './validation';

describe('escapeCsvCell', () => {
  it.each(['=SUM(A1)', '+1', '-2+3', '@cmd', '\tx', '\rx'])('neutralises formula prefix %j', (v) => {
    expect(escapeCsvCell(v).replace(/^"/, '')).toMatch(/^'/);
  });
  it('quotes commas, quotes and newlines (RFC 4180)', () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('l1\nl2')).toBe('"l1\nl2"');
  });
  it('handles null, numbers and plain text', () => {
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
    expect(escapeCsvCell(5)).toBe('5');
    expect(escapeCsvCell('hello')).toBe('hello');
  });
  it('quotes a formula that also contains a comma', () => {
    expect(escapeCsvCell('=1,2')).toBe(`"'=1,2"`);
  });
});

describe('paymentsToCsv', () => {
  const p: PaymentDto = {
    id: 'pay_1',
    mode: 'test',
    amount: 12345,
    currency: 'USD',
    fee: 388,
    net: 11957,
    status: 'succeeded',
    method: 'card',
    cardBrand: 'visa',
    description: '=HYPERLINK("http://x")',
    customerEmail: 'a@b.co',
    failureCode: null,
    createdAt: '2026-01-02T03:04:05.000Z',
  };
  it('writes a header, decimal amounts from integers and escapes dangerous cells', () => {
    const lines = paymentsToCsv([p]).trimEnd().split('\r\n');
    expect(lines[0]).toBe('id,created_at,status,amount,currency,fee,net,method,card_brand,customer_email,description,failure_code');
    expect(lines[1]).toBe(`pay_1,2026-01-02T03:04:05.000Z,succeeded,123.45,USD,3.88,119.57,card,visa,a@b.co,"'=HYPERLINK(""http://x"")",`);
  });
});

describe('minorToMajor', () => {
  it('formats integer minor units without floats', () => {
    expect(minorToMajor(0)).toBe('0.00');
    expect(minorToMajor(5)).toBe('0.05');
    expect(minorToMajor(100)).toBe('1.00');
    expect(minorToMajor(12345)).toBe('123.45');
    expect(minorToMajor(-250)).toBe('-2.50');
  });
});

describe('validateTestPaymentAmount', () => {
  it('accepts valid amounts as minor units', () => {
    expect(validateTestPaymentAmount('25')).toEqual({ ok: true, minor: 2500 });
    expect(validateTestPaymentAmount('0.50')).toEqual({ ok: true, minor: 50 });
    expect(validateTestPaymentAmount('1,234.5')).toEqual({ ok: true, minor: 123450 });
  });
  it.each(['', 'abc', '1.234', '-5', '0.10', '1000000'])('rejects %j', (v) => {
    expect(validateTestPaymentAmount(v).ok).toBe(false);
  });
});
