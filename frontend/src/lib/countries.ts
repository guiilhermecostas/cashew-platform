import { COUNTRIES, COUNTRY_CODES } from '@cashew/shared';
import { currentLocale } from '../i18n/runtime';
import { localeInfo } from '../i18n/locales';

/**
 * Country names in the language of the screen. English is the data in `@cashew/shared` (unchanged); any other language uses the browser's own region
 * names (`Intl.DisplayNames`), falling back to the English name for a code it does not know.
 */
const names = new Map<string, Intl.DisplayNames>();
const display = (lang: string) => {
  let d = names.get(lang);
  if (!d) names.set(lang, (d = new Intl.DisplayNames([lang], { type: 'region' })));
  return d;
};

export function countryName(code: string): string {
  const english = (COUNTRIES as Readonly<Record<string, string>>)[code] ?? code;
  if (currentLocale() === 'en') return english;
  try {
    const n = display(localeInfo(currentLocale()).date).of(code);
    return n && n !== code ? n : english;
  } catch {
    return english;
  }
}

/** Every country code, ordered by the name in the language of the screen (English keeps the order of `@cashew/shared`). */
export function countryCodesSorted(): readonly (typeof COUNTRY_CODES)[number][] {
  if (currentLocale() === 'en') return COUNTRY_CODES;
  const lang = localeInfo(currentLocale()).date;
  return [...COUNTRY_CODES].sort((a, b) => countryName(a).localeCompare(countryName(b), lang));
}
