import {
  AsYouType,
  getCountries,
  getCountryCallingCode,
  getExampleNumber,
  parsePhoneNumberFromString,
  type CountryCode,
} from 'libphonenumber-js/max';
import examples from 'libphonenumber-js/examples.mobile.json';
import { currentLocale } from '../i18n/runtime';
import { localeInfo } from '../i18n/locales';

export type { CountryCode };

export interface PhoneCountry {
  code: CountryCode;
  name: string;
  /** Country calling code without "+", e.g. "49". */
  dial: string;
}

const cache = new Map<string, PhoneCountry[]>();

/** Every country the numbering-plan metadata knows, named and sorted in the language of the screen (English by default). */
export function phoneCountries(): PhoneCountry[] {
  const lang = currentLocale() === 'en' ? 'en' : localeInfo(currentLocale()).date;
  let list = cache.get(lang);
  if (!list) {
    const regionNames = new Intl.DisplayNames([lang], { type: 'region' });
    list = getCountries()
      .map((code) => ({ code, name: regionNames.of(code) ?? code, dial: getCountryCallingCode(code) }))
      .filter((c) => c.name !== c.code) // drop territories without a display name
      .sort((a, b) => a.name.localeCompare(b.name, lang));
    cache.set(lang, list);
  }
  return list;
}

/** Best-guess default from the browser's language list (e.g. "de-DE" → DE); falls back to the US. */
export function defaultPhoneCountry(langs: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages): CountryCode {
  const known = new Set(phoneCountries().map((c) => c.code));
  for (const l of langs) {
    const region = l.split('-')[1]?.toUpperCase();
    if (region && known.has(region as CountryCode)) return region as CountryCode;
  }
  return 'US';
}

/** Example in the country's own national format — used as placeholder and hint, e.g. "(201) 555-0123". */
export const exampleNational = (country: CountryCode): string => getExampleNumber(country, examples)?.formatNational() ?? '';

/** Formats national digits the way people in that country write them (as-you-type). */
export const formatNational = (country: CountryCode, digits: string): string => (digits ? new AsYouType(country).input(digits) : '');

/** National digits → E.164 (drops trunk prefixes like Germany's leading 0). Partial numbers still produce a "+CC…" string. */
export function toE164(country: CountryCode, digits: string): string {
  if (!digits) return '';
  const t = new AsYouType(country);
  t.input(digits);
  return t.getNumber()?.number ?? `+${getCountryCallingCode(country)}${digits}`;
}

/** Splits a stored E.164 value back into country + national digits (null if unparsable). */
export function splitE164(value: string): { country: CountryCode; digits: string } | null {
  const p = value ? parsePhoneNumberFromString(value) : undefined;
  if (!p) return null;
  const country = p.country ?? preferredCountry(p.countryCallingCode);
  // formatNational() keeps the local trunk prefix people actually write (Germany: 030…, UK: 020…), so the field reopens formatted.
  return country ? { country, digits: p.formatNational().replace(/\D/g, '') } : null;
}

const PREFERRED: Record<string, CountryCode> = {
  '1': 'US',
  '7': 'RU',
  '44': 'GB',
  '39': 'IT',
  '358': 'FI',
  '47': 'NO',
  '61': 'AU',
  '212': 'MA',
  '262': 'RE',
  '590': 'GP',
};
function preferredCountry(calling: string): CountryCode | undefined {
  return PREFERRED[calling] ?? phoneCountries().find((c) => c.dial === calling)?.code;
}

/**
 * Typed or pasted international input ("+49 30 123456"). Returns the resolved country and national digits as soon as the
 * calling code is recognised, or null while it is still incomplete ("+", "+4").
 */
export function detectInternational(raw: string): { country: CountryCode; digits: string } | null {
  const t = new AsYouType();
  t.input(raw.trim());
  const calling = t.getCallingCode();
  if (!calling) return null;
  const country = t.getCountry() ?? preferredCountry(calling);
  if (!country) return null;
  return { country, digits: t.getNumber()?.nationalNumber ?? '' };
}

/** Index in `formatted` right after the n-th digit (for keeping the caret stable while reformatting). */
export function caretAfterDigits(formatted: string, n: number): number {
  if (n <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i]!) && ++seen === n) return i + 1;
  }
  return formatted.length;
}
