import type { KycDetailsRequest } from './kyc.js';

/**
 * Tax and registration numbers of the identity verification, by country. Cash.ew onboards businesses worldwide, and most countries have no
 * number the form can check, so the rule is simple: Brazil needs a valid CPF (individuals) or CNPJ (companies), checked by their check digits;
 * everywhere else a tax ID is optional and free-form. The labels, the hints and the validation come from here for the web app AND the API.
 */
export interface TaxIdField {
  label: string;
  hint: string;
  placeholder: string;
  required: boolean;
}
export interface TaxIdSpec {
  /** Individuals: `taxId`. */
  individualTaxId: TaxIdField;
  /** Companies: `registrationNumber` (always required; in Brazil it is the CNPJ). */
  companyRegistration: TaxIdField;
  /** Companies: `taxId`. */
  companyTaxId: TaxIdField;
}

const GENERIC: TaxIdSpec = {
  individualTaxId: {
    label: 'Tax ID (optional)',
    hint: 'Your personal tax or national ID number, if you have one.',
    placeholder: '',
    required: false,
  },
  companyRegistration: {
    label: 'Company registration number',
    hint: 'The number on your certificate of incorporation.',
    placeholder: '',
    required: true,
  },
  companyTaxId: { label: 'Tax ID (optional)', hint: 'VAT, EIN or the equivalent in your country.', placeholder: '', required: false },
};
const BRAZIL: TaxIdSpec = {
  individualTaxId: { label: 'CPF', hint: 'Your 11-digit CPF.', placeholder: '000.000.000-00', required: true },
  companyRegistration: { label: 'CNPJ', hint: 'The 14-character CNPJ of the company.', placeholder: '00.000.000/0000-00', required: true },
  companyTaxId: {
    label: 'State registration (optional)',
    hint: 'Inscrição estadual, if the company has one.',
    placeholder: '',
    required: false,
  },
};

export const taxIdSpec = (country: string | null | undefined): TaxIdSpec => (country === 'BR' ? BRAZIL : GENERIC);

const strip = (raw: string) => raw.replace(/[\s.\-/]/g, '');

/** CPF: 11 digits with two check digits (mod 11); the repeated-digit numbers (111.111.111-11…) pass the maths but are not issued. */
export function isValidCpf(raw: string): boolean {
  const d = strip(raw);
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  const check = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}

/**
 * CNPJ: 12 characters + 2 check digits (mod 11). Since July 2026 new CNPJs may contain letters; a character's value is its ASCII code minus 48, which
 * leaves the old all-digit numbers computing exactly as before.
 */
export function isValidCnpj(raw: string): boolean {
  const d = strip(raw).toUpperCase();
  if (!/^[0-9A-Z]{12}\d{2}$/.test(d) || /^(.)\1{13}$/.test(d)) return false;
  const value = (i: number) => d.charCodeAt(i) - 48;
  const digit = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < len; i++) sum += value(i) * weights[i]!;
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return digit(12) === Number(d[12]) && digit(13) === Number(d[13]);
}

/** Canonical stored form of a Brazilian number: no punctuation, letters upper-case. */
export const canonicalTaxId = (raw: string): string => strip(raw).toUpperCase();

/**
 * Field errors (keyed like the form fields) for the tax numbers of `details` in `country`. Empty = fine. This is the single check: the wizard runs it
 * before saving and the API runs it again.
 */
export function taxIdProblems(d: KycDetailsRequest, country: string | null | undefined): Record<string, string> {
  if (country !== 'BR') return {};
  if (d.businessType === 'individual') {
    return d.taxId && isValidCpf(d.taxId) ? {} : { taxId: d.taxId ? 'Enter a valid CPF' : 'Enter your CPF' };
  }
  return isValidCnpj(d.registrationNumber) ? {} : { registrationNumber: 'Enter a valid CNPJ' };
}

/** The details with Brazilian numbers in their canonical form (the rest is untouched). Call after `taxIdProblems` found nothing. */
export function withCanonicalTaxIds(d: KycDetailsRequest, country: string | null | undefined): KycDetailsRequest {
  if (country !== 'BR') return d;
  return d.businessType === 'individual'
    ? { ...d, ...(d.taxId ? { taxId: canonicalTaxId(d.taxId) } : {}) }
    : { ...d, registrationNumber: canonicalTaxId(d.registrationNumber) };
}
