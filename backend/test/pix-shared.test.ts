import { describe, expect, it } from 'vitest';
import {
  BRL_PIX_ONLY_MESSAGE,
  CURRENCIES,
  CreatePaymentSessionRequestSchema,
  DashboardCreateSessionRequestSchema,
  FALLBACK_FEE_RATES,
  PIX_BRL_ONLY_MESSAGE,
  PIX_CURRENCY,
  PIX_TEST_DOCUMENTS,
  PixCustomerSchema,
  PixStartRequestSchema,
  effectiveSchedule,
  formatMoney,
  normalizeBrMobile,
  normalizeBrTaxId,
  normalizeCnpj,
  normalizeCpf,
  offeredMethods,
  pixScenarioFor,
} from '@cashew/shared';

describe('CPF', () => {
  it('accepts real CPFs with or without punctuation', () => {
    expect(normalizeCpf('529.982.247-25')).toBe('52998224725');
    expect(normalizeCpf(' 52998224725 ')).toBe('52998224725');
    expect(normalizeCpf('111.444.777-35')).toBe('11144477735');
  });
  it('refuses a wrong check digit, repeated digits, the wrong length and letters', () => {
    for (const bad of [
      '52998224724',
      '52998224735',
      '11111111111',
      '00000000000',
      '5299822472',
      '529982247250',
      'abcdefghijk',
      '',
      '529.982.247-2x',
    ])
      expect(normalizeCpf(bad), bad).toBeNull();
  });
  it('every documented test document is a valid CPF', () => {
    for (const d of PIX_TEST_DOCUMENTS) expect(normalizeCpf(d.document), d.document).toBe(d.document);
  });
});

describe('CNPJ', () => {
  it('accepts numeric CNPJs with or without punctuation', () => {
    expect(normalizeCnpj('11.222.333/0001-81')).toBe('11222333000181');
    expect(normalizeCnpj('11222333000181')).toBe('11222333000181');
  });
  it('accepts the alphanumeric CNPJ (letters count as their ASCII code minus 48), upper-cased', () => {
    expect(normalizeCnpj('12.ABC.345/01DE-35')).toBe('12ABC34501DE35');
    expect(normalizeCnpj('12abc34501de35')).toBe('12ABC34501DE35');
  });
  it('refuses a wrong check digit, repeated characters, letters in the check digits and the wrong length', () => {
    for (const bad of [
      '11222333000182',
      '12ABC34501DE36',
      '00000000000000',
      '11111111111111',
      '12ABC34501DEAB',
      '1122233300018',
      '112223330001811',
      '',
    ])
      expect(normalizeCnpj(bad), bad).toBeNull();
  });
  it('normalizeBrTaxId tells which one it is', () => {
    expect(normalizeBrTaxId('529.982.247-25')).toEqual({ kind: 'cpf', value: '52998224725' });
    expect(normalizeBrTaxId('11.222.333/0001-81')).toEqual({ kind: 'cnpj', value: '11222333000181' });
    expect(normalizeBrTaxId('123')).toBeNull();
  });
});

describe('Brazilian mobile phone', () => {
  it('accepts area code + 9 + eight digits, with the country code or punctuation', () => {
    expect(normalizeBrMobile('(11) 91234-5678')).toBe('5511912345678');
    expect(normalizeBrMobile('+55 11 91234 5678')).toBe('5511912345678');
    expect(normalizeBrMobile('5511912345678')).toBe('5511912345678');
    expect(normalizeBrMobile('11912345678')).toBe('5511912345678');
  });
  it('refuses landlines, a missing 9, an area code starting with 0 and other countries', () => {
    for (const bad of ['(11) 3123-4567', '1181234-5678', '(01) 91234-5678', '+351912345678', '12345', ''])
      expect(normalizeBrMobile(bad), bad).toBeNull();
  });
});

describe('the payer', () => {
  const ok = { name: 'Rita Almeida', email: 'rita@example.com.br', taxId: '529.982.247-25' };
  it('normalises the document and the phone; the phone is optional and may be blank', () => {
    expect(PixCustomerSchema.parse({ ...ok, phone: '(11) 91234-5678' })).toEqual({ ...ok, taxId: '52998224725', phone: '5511912345678' });
    expect(PixCustomerSchema.parse(ok).phone).toBeUndefined();
    expect(PixCustomerSchema.parse({ ...ok, phone: '  ' }).phone).toBeUndefined();
  });
  it('refuses a bad name, e-mail, document or phone, and unknown fields, without echoing the value in the message', () => {
    for (const bad of [{ name: 'R' }, { name: 'Rita\u0000' }, { email: 'nope' }, { taxId: '123' }, { phone: '12345' }, { extra: 1 }]) {
      const r = PixCustomerSchema.safeParse({ ...ok, ...bad });
      expect(r.success, JSON.stringify(bad)).toBe(false);
      if (!r.success) expect(JSON.stringify(r.error.issues)).not.toContain('"123"');
    }
  });
  it('the hosted page may leave the e-mail out (the link may already have one)', () => {
    expect(PixStartRequestSchema.safeParse({ name: 'Rita Almeida', taxId: '52998224725' }).success).toBe(true);
    expect(PixStartRequestSchema.safeParse({ taxId: '52998224725' }).success).toBe(false);
  });
});

describe('payment session rules', () => {
  const base = {
    amount: 10_000,
    currency: 'brl',
    paymentMethod: 'pix',
    customerEmail: 'rita@example.com.br',
    customer: { name: 'Rita Almeida', taxId: '529.982.247-25' },
  };
  const messages = (r: ReturnType<typeof CreatePaymentSessionRequestSchema.safeParse>) =>
    r.success ? [] : r.error.issues.map((i) => i.message);

  it('BRL is a currency, with its symbol and formatting', () => {
    expect(CURRENCIES).toContain('BRL');
    expect(PIX_CURRENCY).toBe('BRL');
    expect(formatMoney(12_345, 'BRL')).toMatch(/^R\$\s?123[.,]45$/); // the symbol and two decimals (the separator follows the locale of the runtime)
  });
  it('Pix with a customer in BRL is valid and the customer comes out normalised', () => {
    const r = CreatePaymentSessionRequestSchema.safeParse(base);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.customer).toEqual({ name: 'Rita Almeida', taxId: '52998224725' });
  });
  it('BRL without a method means Pix; USD and EUR without a method still mean card', () => {
    expect(offeredMethods({ currency: 'BRL' })).toEqual(['pix']);
    expect(offeredMethods({ currency: 'USD' })).toEqual(['card']);
    expect(offeredMethods({ currency: 'EUR' })).toEqual(['card']);
    expect(offeredMethods({ currency: 'BRL', paymentMethods: ['pix'] })).toEqual(['pix']);
    const r = CreatePaymentSessionRequestSchema.safeParse({ amount: 5_000, currency: 'BRL' });
    expect(r.success).toBe(true);
  });
  it('Pix outside BRL, and BRL outside Pix, are refused with their own messages', () => {
    expect(messages(CreatePaymentSessionRequestSchema.safeParse({ ...base, currency: 'usd' }))).toContain(PIX_BRL_ONLY_MESSAGE);
    expect(messages(CreatePaymentSessionRequestSchema.safeParse({ ...base, currency: 'eur' }))).toContain(PIX_BRL_ONLY_MESSAGE);
    expect(messages(CreatePaymentSessionRequestSchema.safeParse({ amount: 5_000, currency: 'brl', paymentMethod: 'card' }))).toContain(
      BRL_PIX_ONLY_MESSAGE,
    );
    expect(
      messages(CreatePaymentSessionRequestSchema.safeParse({ amount: 5_000, currency: 'brl', paymentMethods: ['card', 'pix'] })),
    ).toContain(BRL_PIX_ONLY_MESSAGE);
    expect(
      CreatePaymentSessionRequestSchema.safeParse({
        amount: 5_000,
        currency: 'brl',
        paymentMethod: 'mbway',
        customer: { name: 'Rita', phone: '912345678', taxId: '123456789' },
      }).success,
    ).toBe(false);
  });
  it('paymentMethod "pix" needs a customer; a customer is refused on a card link; a bad document is reported under customer.taxId', () => {
    expect(CreatePaymentSessionRequestSchema.safeParse({ ...base, customer: undefined }).success).toBe(false);
    expect(
      CreatePaymentSessionRequestSchema.safeParse({
        amount: 5_000,
        currency: 'usd',
        customer: { name: 'Rita Almeida', taxId: '52998224725' },
      }).success,
    ).toBe(false);
    const bad = CreatePaymentSessionRequestSchema.safeParse({ ...base, customer: { name: 'Rita Almeida', taxId: '123' } });
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues.map((i) => i.path.join('.'))).toContain('customer.taxId');
  });
  it('the dashboard body follows the same rules and also types the customer', () => {
    const r = DashboardCreateSessionRequestSchema.safeParse({ ...base, mode: 'test' });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data).toMatchObject({ mode: 'test', customer: { taxId: '52998224725' } });
    expect(DashboardCreateSessionRequestSchema.safeParse({ ...base, mode: 'test', currency: 'usd' }).success).toBe(false);
  });
  it('MB WAY keeps working exactly as before', () => {
    const r = CreatePaymentSessionRequestSchema.safeParse({
      amount: 10_000,
      currency: 'eur',
      paymentMethod: 'mbway',
      customer: { name: 'Rita Almeida', phone: '912345678', taxId: '123456789' },
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.customer).toEqual({ name: 'Rita Almeida', phone: '+351912345678', taxId: '123456789' });
  });
});

describe('the test documents', () => {
  it('map to their scenario; any other valid document pays', () => {
    expect(PIX_TEST_DOCUMENTS.map((d) => d.scenario)).toEqual(['paid', 'expired', 'med', 'unavailable']);
    expect(pixScenarioFor('11144477735')).toBe('expired');
    expect(pixScenarioFor('39053344705')).toBe('med');
    expect(pixScenarioFor('16899535009')).toBe('unavailable');
    expect(pixScenarioFor('12345678909')).toBe('paid');
    expect(pixScenarioFor('11222333000181')).toBe('paid');
  });
});

describe('fees', () => {
  it('Pix has a price in BRL only, as one payment; cards and MB WAY never get a BRL line', () => {
    const rows = effectiveSchedule([]);
    const brl = rows.filter((r) => r.currency === 'BRL');
    expect(brl.map((r) => r.method)).toEqual(['pix']);
    expect(brl[0]).toMatchObject({
      installments: 1,
      percentBps: FALLBACK_FEE_RATES.BRL.percentBps,
      fixedAmount: FALLBACK_FEE_RATES.BRL.fixedAmount,
      source: 'fallback',
    });
    expect(rows.filter((r) => r.method === 'pix').every((r) => r.currency === 'BRL')).toBe(true);
    expect(rows.some((r) => r.method === 'card' && r.currency === 'BRL')).toBe(false);
    expect(rows.some((r) => r.method === 'mbway' && r.currency === 'EUR')).toBe(true);
  });
});
