import { describe, expect, it } from 'vitest';
import { checkAddress, suggestedWalletName } from '../payout-wallets/wallet';
import { buildDetailsPayload, validateDetails } from './DetailsStep';
import { EMPTY_DATE, parseIsoDate, toIsoDate } from './DateOfBirthField';
import { formatBytes, validateDocumentFile } from './files';
import { firstIncompleteStep, isEditableStatus, nextStep, prevStep } from './steps';

const steps = (o: Partial<Record<'business' | 'details' | 'documents' | 'payout', boolean>> = {}) => ({
  business: false,
  details: false,
  documents: false,
  payout: false,
  ...o,
});

describe('step resolution', () => {
  it('opens at the first incomplete step', () => {
    expect(firstIncompleteStep(steps())).toBe('business');
    expect(firstIncompleteStep(steps({ business: true }))).toBe('details');
    expect(firstIncompleteStep(steps({ business: true, details: true }))).toBe('documents');
    expect(firstIncompleteStep(steps({ business: true, details: true, documents: true }))).toBe('payout');
    expect(firstIncompleteStep(steps({ business: true, details: true, documents: true, payout: true }))).toBe('review');
  });
  it('does not skip an incomplete earlier step even if a later one is done', () => {
    expect(firstIncompleteStep(steps({ business: true, documents: true, payout: true }))).toBe('details');
  });
  it('moves next/back within bounds and knows which statuses are editable', () => {
    expect(nextStep('review')).toBe('review');
    expect(prevStep('business')).toBe('business');
    expect(nextStep('business')).toBe('details');
    expect(['not_started', 'in_progress', 'rejected'].every((s) => isEditableStatus(s as never))).toBe(true);
    expect(isEditableStatus('pending_review')).toBe(false);
    expect(isEditableStatus('approved')).toBe(false);
  });
});

describe('wallet address validation wiring', () => {
  const TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
  const EVM = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
  it('is quiet while typing, then validates the address of the chosen network', () => {
    expect(checkAddress('tron', '').state).toBe('empty');
    expect(checkAddress('tron', 'TR7NHqje').state).toBe('incomplete');
    expect(checkAddress('tron', TRON).state).toBe('valid');
    expect(checkAddress('tron', `${TRON.slice(0, -1)}u`).state).toBe('invalid'); // checksum
    expect(checkAddress('tron', EVM).state).toBe('invalid'); // a complete address of another network
    expect(checkAddress('ethereum', EVM).state).toBe('valid');
    expect(checkAddress('ethereum', '0xdAC17F95').state).toBe('incomplete');
    expect(checkAddress('bsc', '0x0000000000000000000000000000000000000000').state).toBe('invalid'); // burn address
    expect(checkAddress('solana', 'So11111111111111111111111111111111111111112').state).toBe('valid');
    expect(checkAddress('solana', '11111111111111111111111111111111').state).toBe('invalid');
    expect(checkAddress('tron', '  ').state).toBe('empty');
  });
  it('the message names the network and what its address looks like', () => {
    const c = checkAddress('ethereum', `${EVM}0`);
    expect(c.state).toBe('invalid');
    expect(c.message).toMatch(/valid Ethereum address.*0x.*42 characters/);
  });
  it('suggests a wallet name from the legal name', () => {
    expect(suggestedWalletName({ legalFirstName: 'Ada' })).toBe('Ada’s wallet');
    expect(suggestedWalletName({ representativeFirstName: 'Grace' })).toBe('Grace’s wallet');
    expect(suggestedWalletName(null)).toBe('Main wallet');
  });
});

describe('document file pre-validation', () => {
  const f = (name: string, size: number, type: string) => ({ name, size, type });
  it('accepts PDF, JPEG and PNG up to 5 MB', () => {
    expect(validateDocumentFile(f('id.pdf', 1000, 'application/pdf'))).toBeNull();
    expect(validateDocumentFile(f('id.png', 5 * 1024 * 1024, 'image/png'))).toBeNull();
    expect(validateDocumentFile(f('id.JPG', 10, ''))).toBeNull(); // browsers sometimes leave type empty: fall back to the extension
  });
  it('rejects wrong types, empty files and files over 5 MB', () => {
    expect(validateDocumentFile(f('id.gif', 1000, 'image/gif'))).toMatch(/PDF, JPEG or PNG/);
    expect(validateDocumentFile(f('notes.txt', 1000, 'text/plain'))).toMatch(/PDF, JPEG or PNG/);
    expect(validateDocumentFile(f('big.pdf', 5 * 1024 * 1024 + 1, 'application/pdf'))).toMatch(/maximum is 5\.0 MB/);
    expect(validateDocumentFile(f('empty.pdf', 0, 'application/pdf'))).toMatch(/empty/);
  });
  it('formats sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
  });
});

describe('legal details forms', () => {
  const dob = { y: '1990', m: '4', d: '7' };
  it('round-trips the date of birth selects', () => {
    expect(toIsoDate(dob)).toBe('1990-04-07');
    expect(toIsoDate({ ...dob, d: '' })).toBe('');
    expect(parseIsoDate('1990-04-07')).toEqual(dob);
    expect(parseIsoDate('nope')).toEqual(EMPTY_DATE);
  });
  const person = {
    legalFirstName: 'Ada',
    legalLastName: 'Lovelace',
    addressLine1: '1 Main St',
    addressLine2: '',
    city: 'Berlin',
    state: '',
    postalCode: '10115',
  };
  it('builds an individual payload without empty optional fields', () => {
    const p = buildDetailsPayload('individual', person, dob);
    expect(p).toEqual({
      businessType: 'individual',
      legalFirstName: 'Ada',
      legalLastName: 'Lovelace',
      addressLine1: '1 Main St',
      city: 'Berlin',
      postalCode: '10115',
      dateOfBirth: '1990-04-07',
    });
    expect(validateDetails('individual', person, dob).errors).toBeUndefined();
  });
  it('reuses the shared schema: under-18s and missing fields are reported per field', () => {
    const young = validateDetails('individual', person, { y: String(new Date().getFullYear() - 10), m: '1', d: '1' });
    expect(young.errors?.dateOfBirth).toMatch(/18/);
    const empty = validateDetails('individual', { ...person, legalFirstName: '', city: '' }, { y: '', m: '', d: '' });
    expect(empty.errors).toMatchObject({ legalFirstName: 'Required', city: 'Required', dateOfBirth: 'Select your full date of birth' });
  });
  it('validates the company shape', () => {
    const company = {
      legalName: 'Acme GmbH',
      registrationNumber: 'HRB 1',
      taxId: '',
      website: '',
      addressLine1: 'x 1',
      city: 'Berlin',
      postalCode: '10115',
      representativeFirstName: 'Ada',
      representativeLastName: 'L',
      representativeTitle: 'CEO',
    };
    expect(validateDetails('company', company, dob).errors).toBeUndefined();
    expect(validateDetails('company', { ...company, registrationNumber: '' }, dob).errors?.registrationNumber).toBe('Required');
  });
});

import { formatDateOnly } from './files';
describe('date-only formatting', () => {
  it('never shifts the calendar day', () => {
    expect(formatDateOnly('1990-04-07')).toBe('7 Apr 1990');
    expect(formatDateOnly('garbage')).toBe('garbage');
  });
});
