import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { COUNTRY_CODES } from '@cashew/shared';
import { activate } from '../i18n/runtime';
import { setActiveLocale } from '../i18n/catalogs';
import { DateOfBirthField, EMPTY_DATE } from '../features/onboarding/DateOfBirthField';
import { formatBytes, formatDateOnly, validateDocumentFile } from '../features/onboarding/files';
import { countLabel, formatSuccessRate } from '../features/home/metrics';
import { countryCodesSorted, countryName } from './countries';
import { installmentsLabel, methodLabel, rateText } from './fees';
import { phoneCountries } from './phone';

afterEach(() => activate('en', []));

describe('country names follow the language', () => {
  it('English is the data of @cashew/shared, in the order it always had', () => {
    expect(countryName('BR')).toBe('Brazil');
    expect(countryName('DE')).toBe('Germany');
    expect(countryCodesSorted()).toBe(COUNTRY_CODES);
    expect(phoneCountries().find((c) => c.code === 'BR')!.name).toBe('Brazil');
  });

  it('Portuguese names them in Portuguese, sorts by the Portuguese name, and falls back to English for a code it does not know', async () => {
    await setActiveLocale('pt-BR');
    expect(countryName('BR')).toBe('Brasil');
    expect(countryName('DE')).toBe('Alemanha');
    expect(countryName('US')).toBe('Estados Unidos');
    expect(countryName('not-a-code')).toBe('not-a-code');
    const sorted = countryCodesSorted();
    expect(sorted).toHaveLength(COUNTRY_CODES.length);
    expect(new Set(sorted).size).toBe(COUNTRY_CODES.length); // the same countries, only reordered
    const names = sorted.map(countryName);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'pt-BR')));
    expect(names[0]).toMatch(/^A/);
    const phone = phoneCountries();
    expect(phone.find((c) => c.code === 'BR')!.name).toBe('Brasil');
    expect(phone.map((c) => c.name)).toEqual([...phone.map((c) => c.name)].sort((a, b) => a.localeCompare(b, 'pt-BR')));
  });
});

describe('fee wording, sizes, dates and counts follow the language', () => {
  it('English is unchanged', () => {
    expect(installmentsLabel(3)).toBe('3 installments');
    expect(installmentsLabel(1)).toBe('Single payment');
    expect(installmentsLabel(0)).toBe('Any');
    expect(methodLabel('*')).toBe('Any method');
    expect(rateText(0, 0, 'USD')).toBe('No fee');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB');
    expect(formatDateOnly('1990-04-07')).toBe('7 Apr 1990');
    expect(countLabel(1)).toBe('1 transaction');
    expect(countLabel(0)).toBe('0 transactions');
    expect(formatSuccessRate({ successRate: 0.967, failedCount: 1, succeededCount: 29 })).toBe('96.7%');
    expect(validateDocumentFile({ name: 'a.exe', size: 10, type: 'application/x-msdownload' })).toBe(
      'Only PDF, JPEG or PNG files are accepted.',
    );
  });

  it('Portuguese uses its own words, decimal comma, month names and the singular for zero', async () => {
    await setActiveLocale('pt-BR');
    expect(installmentsLabel(3)).toBe('3 parcelas');
    expect(installmentsLabel(1)).toBe('À vista');
    expect(installmentsLabel(0)).toBe('Qualquer');
    expect(methodLabel('*')).toBe('Qualquer método');
    expect(rateText(0, 0, 'USD')).toBe('Sem taxa');
    expect(rateText(500, 100, 'USD')).toMatch(/^5 % \+ US\$\s1,00$/);
    expect(formatBytes(1536)).toBe('1,5 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2,0 MB');
    expect(formatDateOnly('1990-04-07')).toMatch(/^7 de abr\.? de 1990$/);
    expect(countLabel(0)).toBe('0 transação');
    expect(countLabel(1)).toBe('1 transação');
    expect(countLabel(2)).toBe('2 transações');
    expect(formatSuccessRate({ successRate: 0.967, failedCount: 1, succeededCount: 29 })).toBe('96,7%');
    expect(validateDocumentFile({ name: 'a.exe', size: 10, type: 'application/x-msdownload' })).toBe(
      'Somente arquivos PDF, JPEG ou PNG são aceitos.',
    );
    expect(validateDocumentFile({ name: 'a.pdf', size: 0, type: 'application/pdf' })).toBe('Este arquivo está vazio.');
    expect(validateDocumentFile({ name: 'a.pdf', size: 50 * 1024 * 1024, type: 'application/pdf' })).toMatch(
      /^Este arquivo tem 50,0 MB\. O máximo é /,
    );
  });

  it('the date-of-birth field names its months in the language of the screen', async () => {
    const field = <DateOfBirthField label="Date of birth" value={EMPTY_DATE} onChange={() => undefined} prefix="dob" />;
    const en = render(field);
    expect(screen.getByRole('option', { name: 'March' })).toBeInTheDocument();
    en.unmount();
    await setActiveLocale('pt-BR');
    render(<DateOfBirthField label="Data de nascimento" value={EMPTY_DATE} onChange={() => undefined} prefix="dob" />);
    expect(screen.getByRole('option', { name: 'março' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Mês' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Data de nascimento, ano' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'March' })).toBeNull();
  });
});
