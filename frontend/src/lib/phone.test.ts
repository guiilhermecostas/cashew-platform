import { describe, expect, it } from 'vitest';
import { normalizePhone } from '@cashew/shared';
import {
  caretAfterDigits,
  defaultPhoneCountry,
  detectInternational,
  exampleNational,
  formatNational,
  phoneCountries,
  splitE164,
  toE164,
} from './phone';

describe('phone helpers', () => {
  it('lists countries alphabetically with calling codes', () => {
    const list = phoneCountries();
    expect(list.length).toBeGreaterThan(200);
    expect(list.find((c) => c.code === 'DE')).toMatchObject({ name: 'Germany', dial: '49' });
    const names = list.map((c) => c.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
  });

  it('formats national digits the way each country writes them', () => {
    expect(formatNational('US', '4155550134')).toBe('(415) 555-0134');
    expect(formatNational('DE', '030123456')).toBe('030 123456');
    expect(formatNational('FR', '0612345678')).toBe('06 12 34 56 78');
    expect(formatNational('US', '')).toBe('');
  });

  it('builds E.164 and drops national trunk prefixes', () => {
    expect(toE164('US', '4155550134')).toBe('+14155550134');
    expect(toE164('DE', '030123456')).toBe('+4930123456');
    expect(toE164('US', '')).toBe('');
  });

  it('shows a country-specific example', () => {
    expect(exampleNational('US')).toMatch(/^\(\d{3}\) \d{3}-\d{4}$/);
    expect(exampleNational('DE')).not.toBe('');
  });

  it('splits stored numbers and detects typed/pasted international numbers', () => {
    expect(splitE164('+4915112345678')).toEqual({ country: 'DE', digits: '015112345678' });
    expect(splitE164('+14155550134')).toEqual({ country: 'US', digits: '4155550134' });
    expect(splitE164('garbage')).toBeNull();
    expect(detectInternational('+49 30 123456')).toEqual({ country: 'DE', digits: '30123456' });
    expect(detectInternational('+')).toBeNull();
    expect(detectInternational('+1')?.country).toBe('US');
  });

  it('picks a default country from the browser language list', () => {
    expect(defaultPhoneCountry(['pt-BR', 'en'])).toBe('BR');
    expect(defaultPhoneCountry(['en'])).toBe('US');
    expect(defaultPhoneCountry([])).toBe('US');
  });

  it('keeps the caret after the same digit when reformatting', () => {
    expect(caretAfterDigits('(415) 555-0134', 3)).toBe(4);
    expect(caretAfterDigits('(415) 555-0134', 0)).toBe(0);
    expect(caretAfterDigits('(415) 555-0134', 99)).toBe(14);
  });
});

describe('shared normalizePhone (same rules as the server)', () => {
  it.each([
    ['+1 (415) 555-0134', '+14155550134'],
    ['+49 30 123456', '+4930123456'],
    ['00 33 1 23 45 67 89', '+33123456789'],
    ['+55 11 98765-4321', '+5511987654321'],
  ])('accepts %s', (input, e164) => expect(normalizePhone(input)).toBe(e164));
  it.each(['', '12345', '+1 123 456 7890', '+49', '+999 123', '+1 415 555 0134 ext 12', '+1'.padEnd(60, '1'), 'abc'])(
    'rejects %j',
    (input) => expect(normalizePhone(input)).toBeNull(),
  );
});
