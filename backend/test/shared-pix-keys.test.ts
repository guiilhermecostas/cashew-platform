import { describe, expect, it } from 'vitest';
import {
  CreatePixOutRequestSchema,
  PIX_OUT_DEFAULTS,
  PixKeySchema,
  guessPixKeyType,
  maskPixKey,
  maskedPixLabel,
  normalizeEndToEndId,
  normalizePixKey,
  normalizePixPhone,
  pixPayoutStatusOf,
  quotePixPayout,
} from '@cashew/shared';

/** Pix keys, the amount of a Pix withdrawal and the bank's end-to-end id (ADR-0034): pure functions used by the server, the web app and the staff console. */
describe('normalising a key by its type', () => {
  it('CPF and CNPJ: checksums decide, formatting does not matter', () => {
    expect(normalizePixKey('cpf', '529.982.247-25')).toBe('52998224725');
    expect(normalizePixKey('cpf', '52998224725')).toBe('52998224725');
    expect(normalizePixKey('cpf', '52998224726')).toBeNull();
    expect(normalizePixKey('cpf', '11111111111')).toBeNull(); // all the same digit
    expect(normalizePixKey('cpf', '529.982.247-2')).toBeNull();
    expect(normalizePixKey('cnpj', '11.222.333/0001-81')).toBe('11222333000181');
    expect(normalizePixKey('cnpj', '11222333000182')).toBeNull();
    expect(normalizePixKey('cnpj', '52998224725')).toBeNull(); // a CPF is not a CNPJ
    expect(normalizePixKey('cpf', '11222333000181')).toBeNull(); // a CNPJ is not a CPF
  });

  it('e-mail: lower case, one @, a dot in the domain, at most 77 characters', () => {
    expect(normalizePixKey('email', ' Pagamentos@Example.COM ')).toBe('pagamentos@example.com');
    for (const bad of ['nope', 'a@b', 'a b@c.com', '@c.com', 'a@@c.com', `${'a'.repeat(70)}@example.com`, 'a@c..com', 'a@-c.com'])
      expect(normalizePixKey('email', bad), bad).toBeNull();
  });

  it('phone: +55, a REAL area code, 9 digits starting with 9 (or 8 starting 2-5); formatting does not matter', () => {
    expect(normalizePixKey('phone', '(11) 98765-4321')).toBe('+5511987654321');
    expect(normalizePixKey('phone', '+55 21 98765-4321')).toBe('+5521987654321');
    expect(normalizePixKey('phone', '5511987654321')).toBe('+5511987654321');
    expect(normalizePixKey('phone', '1132654321')).toBe('+551132654321');
    expect(normalizePixPhone('0055 11 98765 4321')).toBe('+5511987654321');
    for (const bad of ['52998224725', '(29) 98765-4321', '(10) 98765-4321', '(11) 88765-4321', '98765432', '+1 415 555 0134'])
      expect(normalizePixKey('phone', bad), bad).toBeNull();
  });

  it('random key: a version-4 UUID, any case, returned in lower case', () => {
    expect(normalizePixKey('random', '123E4567-E89B-42D3-A456-426614174000')).toBe('123e4567-e89b-42d3-a456-426614174000');
    for (const bad of [
      '123e4567-e89b-12d3-a456-426614174000',
      '123e4567e89b42d3a456426614174000',
      'abc',
      '123e4567-e89b-42d3-c456-426614174000',
    ])
      expect(normalizePixKey('random', bad), bad).toBeNull();
  });

  it('refuses what is not a string, is empty, or is absurdly long', () => {
    for (const bad of [undefined, null, 1, {}, [], '', 'x'.repeat(101)]) expect(normalizePixKey('cpf', bad as never)).toBeNull();
  });
});

describe('masking', () => {
  it('shows enough to recognise a key, never all of it', () => {
    expect(maskPixKey('cpf', '52998224725')).toBe('•••.982.247-••');
    expect(maskPixKey('cnpj', '11222333000181')).toBe('••.•••.333/0001-••');
    expect(maskPixKey('email', 'pagamentos@example.com')).toBe('p•••@example.com');
    expect(maskPixKey('phone', '+5511987654321')).toBe('+5511••••4321');
    expect(maskPixKey('random', '123e4567-e89b-42d3-a456-426614174000')).toBe('123e4567…4000');
    expect(maskedPixLabel('cpf', '52998224725')).toBe('Pix · CPF · •••.982.247-••');
    for (const [t, k] of [
      ['cpf', '52998224725'],
      ['cnpj', '11222333000181'],
      ['phone', '+5511987654321'],
      ['random', '123e4567-e89b-42d3-a456-426614174000'],
    ] as const)
      expect(maskPixKey(t, k).replace(/[•…\-./+]/g, '')).not.toBe(k);
  });
  it('a value that is not a key of its type is hidden completely', () => {
    expect(maskPixKey('cpf', 'oops')).toBe('•••');
    expect(maskPixKey('email', 'oops')).toBe('•••');
    expect(maskPixKey('phone', 'oops')).toBe('•••');
  });
});

describe('the schema and the guess', () => {
  it('PixKeySchema returns the canonical key and refuses unknown fields', () => {
    expect(PixKeySchema.parse({ keyType: 'cpf', key: ' 529.982.247-25 ' })).toEqual({ keyType: 'cpf', key: '52998224725' });
    expect(PixKeySchema.safeParse({ keyType: 'cpf', key: '123' }).success).toBe(false);
    expect(PixKeySchema.safeParse({ keyType: 'cpf', key: '529.982.247-25', extra: 1 }).success).toBe(false);
    expect(PixKeySchema.safeParse({ keyType: 'nope', key: '529.982.247-25' }).success).toBe(false);
  });
  it('guesses a type for the form to preselect: the checksum decides CPF/CNPJ, never the length alone', () => {
    expect(guessPixKeyType('529.982.247-25')).toBe('cpf');
    expect(guessPixKeyType('11.222.333/0001-81')).toBe('cnpj');
    expect(guessPixKeyType('a@b.com')).toBe('email');
    expect(guessPixKeyType('+5511987654321')).toBe('phone');
    expect(guessPixKeyType('123e4567-e89b-42d3-a456-426614174000')).toBe('random');
    expect(guessPixKeyType('12345678901')).toBeNull();
  });
});

describe('the amount of a Pix withdrawal', () => {
  const terms = { fee: 300, min: 1_000 };
  it('the recipient receives `net`; the fee is added; the total is the sum', () => {
    expect(quotePixPayout({ net: 50_000, terms })).toEqual({ ok: true, net: 50_000, fee: 300, total: 50_300 });
    expect(quotePixPayout({ net: 1_000, terms: { fee: 0, min: 1_000 } })).toEqual({ ok: true, net: 1_000, fee: 0, total: 1_000 });
  });
  it('refuses what is below the minimum, not an integer, not positive, or too large to add safely', () => {
    expect(quotePixPayout({ net: 999, terms })).toEqual({ ok: false, reason: 'below_minimum', minimum: 1_000 });
    for (const net of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 2, 2 ** 60])
      expect(quotePixPayout({ net, terms }), String(net)).toMatchObject({ ok: false });
    expect(quotePixPayout({ net: Number.MAX_SAFE_INTEGER, terms })).toEqual({ ok: false, reason: 'invalid_amount' });
    expect(quotePixPayout({ net: 5_000, terms: { fee: -1, min: 1_000 } })).toEqual({ ok: false, reason: 'invalid_amount' });
  });
  it('never produces a total that is not net + fee, for any input (property)', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    for (let i = 0; i < 2_000; i++) {
      const net = Math.floor(rnd() * 1e9);
      const fee = Math.floor(rnd() * 1e5);
      const q = quotePixPayout({ net, terms: { fee, min: 1 } });
      if (net >= 1) expect(q).toEqual({ ok: true, net, fee, total: net + fee });
    }
  });
  it('the placeholder terms are sane', () => {
    expect(PIX_OUT_DEFAULTS.min).toBeLessThan(PIX_OUT_DEFAULTS.maxPerTransfer);
    expect(PIX_OUT_DEFAULTS.maxPerTransfer).toBeLessThanOrEqual(PIX_OUT_DEFAULTS.maxDaily);
    expect(PIX_OUT_DEFAULTS.approvalThreshold).toBeLessThanOrEqual(PIX_OUT_DEFAULTS.maxPerTransfer);
  });
});

describe('the end-to-end id and the API status', () => {
  it('the id is E or D, 8 digits, 12 digits of date and time, 11 letters or digits', () => {
    expect(normalizeEndToEndId('E00360305202611301200AbCdEfGhIjK')).toBe('E00360305202611301200AbCdEfGhIjK');
    expect(normalizeEndToEndId('  D00360305202611301200AbCdEfGhIjK ')).toBe('D00360305202611301200AbCdEfGhIjK');
    for (const bad of [
      '',
      'X00360305202611301200AbCdEfGhIjK',
      'E0036030520261130120AbCdEfGhIjK',
      'E00360305202611301200AbCdEfGhIj',
      'E00360305202611301200AbCdEfGhI-K',
      'e00360305202611301200AbCdEfGhIjK',
    ])
      expect(normalizeEndToEndId(bad), bad).toBeNull();
  });
  it('pending_review is a pending withdrawal that needs an approval it has not had', () => {
    expect(pixPayoutStatusOf({ status: 'pending', needsApproval: true, approvedAt: null })).toBe('pending_review');
    expect(pixPayoutStatusOf({ status: 'pending', needsApproval: true, approvedAt: '2026-11-30T12:00:00.000Z' })).toBe('pending');
    expect(pixPayoutStatusOf({ status: 'pending', needsApproval: false, approvedAt: null })).toBe('pending');
    expect(pixPayoutStatusOf({ status: 'paid', needsApproval: true, approvedAt: null })).toBe('paid');
  });
});

describe('the API request', () => {
  const ok = { keyType: 'cpf', key: '529.982.247-25', amount: 10_000 };
  it('parses a valid one into the canonical key', () => {
    expect(CreatePixOutRequestSchema.parse({ ...ok, description: ' Payout ', metadata: { order: '42' } })).toMatchObject({
      key: '52998224725',
      amount: 10_000,
      description: 'Payout',
    });
  });
  it('is strict: unknown fields, fractions, strings, negatives and key/type mismatches are refused', () => {
    for (const bad of [
      { ...ok, extra: 1 },
      { ...ok, amount: 1.5 },
      { ...ok, amount: '10000' },
      { ...ok, amount: -1 },
      { ...ok, amount: 99 },
      { ...ok, keyType: 'phone' },
      { ...ok, key: '' },
      { ...ok, description: 'x'.repeat(141) },
    ])
      expect(CreatePixOutRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});
