/**
 * The languages of the web app (ADR-0028). Adding one = a row here, a folder `i18n/<code>/` with the catalogues, and a line in `catalogs.ts`.
 * English is the SOURCE language: the English text is in the code and costs nothing to load; every other language is a catalogue loaded on demand.
 */
export const LOCALES = [
  { code: 'en', short: 'EN', label: 'English', date: 'en-GB', number: 'en-US' },
  { code: 'pt-BR', short: 'PT-BR', label: 'Português (Brasil)', date: 'pt-BR', number: 'pt-BR' },
] as const;
export type LocaleCode = (typeof LOCALES)[number]['code'];
export const DEFAULT_LOCALE: LocaleCode = 'en';

export const isLocale = (v: unknown): v is LocaleCode => typeof v === 'string' && LOCALES.some((l) => l.code === v);
export const localeInfo = (code: LocaleCode) => LOCALES.find((l) => l.code === code)!;

const STORAGE_KEY = 'cw_lang';

/** The person's saved choice, or null. Only a known code is ever returned (a tampered value is ignored). */
export function storedLocale(): LocaleCode | null {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return isLocale(v) ? v : null;
  } catch {
    return null; // private window, blocked storage…
  }
}
export function saveLocale(code: LocaleCode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, code);
  } catch {
    /* the choice lasts for this visit only */
  }
}

/** Best match for the browser's languages (`pt`, `pt-PT`, `pt-BR` → Brazilian Portuguese), else English. */
export function detectLocale(
  languages: readonly string[] = typeof navigator === 'undefined' ? [] : (navigator.languages ?? []),
): LocaleCode {
  for (const l of languages) {
    const lower = l.toLowerCase();
    if (lower === 'pt' || lower.startsWith('pt-')) return 'pt-BR';
    if (lower === 'en' || lower.startsWith('en-')) return 'en';
  }
  return DEFAULT_LOCALE;
}

/** What the app starts in: the saved choice, else the browser's language. */
export const initialLocale = (): LocaleCode => storedLocale() ?? detectLocale();
