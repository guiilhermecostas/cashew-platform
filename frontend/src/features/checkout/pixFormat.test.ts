import { describe, expect, it } from 'vitest';
import { normalizeBrMobile, normalizeBrTaxId } from '@cashew/shared';
import { clockLong, maskMobile, maskTaxId } from './pixFormat';

describe('maskTaxId', () => {
  it('formats a CPF as it is typed, without a dangling separator', () => {
    expect(maskTaxId('')).toBe('');
    expect(maskTaxId('5')).toBe('5');
    expect(maskTaxId('5299')).toBe('529.9');
    expect(maskTaxId('529982')).toBe('529.982');
    expect(maskTaxId('529982247')).toBe('529.982.247');
    expect(maskTaxId('5299822472')).toBe('529.982.247-2');
    expect(maskTaxId('52998224725')).toBe('529.982.247-25');
  });
  it('switches to the CNPJ format from the twelfth character, or at once when there is a letter', () => {
    expect(maskTaxId('112223330001')).toBe('11.222.333/0001');
    expect(maskTaxId('11222333000181')).toBe('11.222.333/0001-81');
    expect(maskTaxId('12ABC34501DE35')).toBe('12.ABC.345/01DE-35');
    expect(maskTaxId('12abc')).toBe('12.ABC');
  });
  it('drops everything that is not a digit or a letter and never exceeds 14 characters', () => {
    expect(maskTaxId('529.982.247-25')).toBe('529.982.247-25');
    expect(maskTaxId('  529 982 247 25 ')).toBe('529.982.247-25');
    expect(maskTaxId('11222333000181999')).toBe('11.222.333/0001-81');
    expect(maskTaxId('--..//')).toBe('');
  });
  it('what it makes is accepted by the shared validators', () => {
    expect(normalizeBrTaxId(maskTaxId('52998224725'))).toEqual({ kind: 'cpf', value: '52998224725' });
    expect(normalizeBrTaxId(maskTaxId('11222333000181'))).toEqual({ kind: 'cnpj', value: '11222333000181' });
  });
});

describe('maskMobile', () => {
  it('formats a mobile number with area code as it is typed', () => {
    expect(maskMobile('')).toBe('');
    expect(maskMobile('1')).toBe('(1');
    expect(maskMobile('11')).toBe('(11');
    expect(maskMobile('119')).toBe('(11) 9');
    expect(maskMobile('1191234')).toBe('(11) 91234');
    expect(maskMobile('11912345')).toBe('(11) 91234-5');
    expect(maskMobile('11912345678')).toBe('(11) 91234-5678');
  });
  it('drops a country code that is followed by a full number, and anything beyond 11 digits', () => {
    expect(maskMobile('+55 11 91234-5678')).toBe('(11) 91234-5678');
    expect(maskMobile('5511912345678')).toBe('(11) 91234-5678');
    expect(maskMobile('119123456789999')).toBe('(11) 91234-5678');
  });
  it('what it makes is accepted by the shared validator', () => {
    expect(normalizeBrMobile(maskMobile('11912345678'))).toBe('5511912345678');
  });
});

describe('clockLong', () => {
  it('is m:ss under an hour and h:mm:ss from an hour on (a Pix code lasts a day)', () => {
    expect(clockLong(0)).toBe('0:00');
    expect(clockLong(59)).toBe('0:59');
    expect(clockLong(125)).toBe('2:05');
    expect(clockLong(3599)).toBe('59:59');
    expect(clockLong(3600)).toBe('1:00:00');
    expect(clockLong(86_399)).toBe('23:59:59');
    expect(clockLong(-5)).toBe('0:00');
  });
});
