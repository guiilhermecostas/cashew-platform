import { describe, expect, it } from 'vitest';
import {
  canonicalTaxId,
  isValidCnpj,
  isValidCpf,
  taxIdProblems,
  taxIdSpec,
  withCanonicalTaxIds,
  type KycDetailsRequest,
} from '@cashew/shared';

describe('CPF', () => {
  it('accepts valid numbers with or without punctuation', () => {
    for (const v of ['529.982.247-25', '52998224725', ' 529 982 247 25 ', '111.444.777-35']) expect(isValidCpf(v), v).toBe(true);
  });
  it('refuses wrong check digits, repeated digits, wrong lengths and letters', () => {
    for (const v of [
      '529.982.247-26',
      '529.982.247-24',
      '111.111.111-11',
      '000.000.000-00',
      '1234',
      '',
      '529982247250',
      'abcdefghijk',
      '5299822472a',
    ])
      expect(isValidCpf(v), v).toBe(false);
  });
});

describe('CNPJ', () => {
  it('accepts valid numbers with or without punctuation', () => {
    for (const v of ['11.222.333/0001-81', '11222333000181', '11.444.777/0001-61']) expect(isValidCnpj(v), v).toBe(true);
  });
  it('accepts the alphanumeric format of 2026 (letters count as ASCII − 48) and refuses a wrong check digit in it', () => {
    expect(isValidCnpj('12.ABC.345/01DE-35')).toBe(true);
    expect(isValidCnpj('12ABC34501DE35')).toBe(true);
    expect(isValidCnpj('12abc34501de35')).toBe(true); // lower case is the same number
    expect(isValidCnpj('12ABC34501DE36')).toBe(false);
    expect(isValidCnpj('12ABC34501DEAB')).toBe(false); // the two check digits are digits
  });
  it('refuses wrong check digits, repeated characters and wrong lengths', () => {
    for (const v of ['11.222.333/0001-82', '00000000000000', '11111111111111', '1122233300018', '112223330001810', '', 'abc'])
      expect(isValidCnpj(v), v).toBe(false);
  });
});

describe('tax IDs by country', () => {
  const individual = {
    businessType: 'individual',
    legalFirstName: 'Ada',
    legalLastName: 'Lovelace',
    dateOfBirth: '1990-05-17',
    addressLine1: 'x',
    city: 'x',
    postalCode: '1',
  } as KycDetailsRequest;
  const company = {
    businessType: 'company',
    legalName: 'x',
    registrationNumber: '11.222.333/0001-81',
    addressLine1: 'x',
    city: 'x',
    postalCode: '1',
    representativeFirstName: 'A',
    representativeLastName: 'B',
    representativeTitle: 'CEO',
    representativeDateOfBirth: '1980-01-01',
  } as KycDetailsRequest;

  it('only Brazil is checked; everywhere else nothing is required', () => {
    expect(taxIdProblems(individual, 'US')).toEqual({});
    expect(taxIdProblems(individual, null)).toEqual({});
    expect(taxIdProblems(individual, 'BR')).toEqual({ taxId: 'Enter your CPF' });
    expect(taxIdProblems({ ...individual, taxId: '529.982.247-26' } as KycDetailsRequest, 'BR')).toEqual({ taxId: 'Enter a valid CPF' });
    expect(taxIdProblems({ ...individual, taxId: '529.982.247-25' } as KycDetailsRequest, 'BR')).toEqual({});
    expect(taxIdProblems(company, 'BR')).toEqual({});
    expect(taxIdProblems({ ...company, registrationNumber: '11.222.333/0001-82' } as KycDetailsRequest, 'BR')).toEqual({
      registrationNumber: 'Enter a valid CNPJ',
    });
    expect(taxIdProblems({ ...company, registrationNumber: 'ANYTHING-123' } as KycDetailsRequest, 'DE')).toEqual({});
  });

  it('labels follow the country', () => {
    expect(taxIdSpec('BR').individualTaxId).toMatchObject({ label: 'CPF', required: true });
    expect(taxIdSpec('BR').companyRegistration.label).toBe('CNPJ');
    expect(taxIdSpec('US').individualTaxId).toMatchObject({ label: 'Tax ID (optional)', required: false });
    expect(taxIdSpec(null).companyRegistration.label).toBe('Company registration number');
  });

  it('Brazilian numbers are stored without punctuation, the rest is untouched', () => {
    expect(canonicalTaxId('529.982.247-25')).toBe('52998224725');
    expect(canonicalTaxId('12.abc.345/01de-35')).toBe('12ABC34501DE35');
    expect(withCanonicalTaxIds({ ...individual, taxId: '529.982.247-25' } as KycDetailsRequest, 'BR')).toMatchObject({
      taxId: '52998224725',
    });
    expect(withCanonicalTaxIds(company, 'BR')).toMatchObject({ registrationNumber: '11222333000181' });
    expect(withCanonicalTaxIds({ ...individual, taxId: ' 12-3 ' } as KycDetailsRequest, 'US')).toMatchObject({ taxId: ' 12-3 ' });
  });
});
