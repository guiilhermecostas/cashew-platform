import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { loadAdmin, setActiveLocale } from './catalogs';
import { DEFAULT_LOCALE, initialLocale, isLocale, saveLocale, type LocaleCode } from './locales';
import { currentLocale } from './runtime';

interface I18nValue {
  locale: LocaleCode;
  /** Loads the language, then switches the whole screen at once. Resolves false when the language could not be loaded (the current one stays). */
  setLocale: (code: LocaleCode) => Promise<boolean>;
}
const Ctx = createContext<I18nValue>({ locale: DEFAULT_LOCALE, setLocale: async () => false });
export const useLocale = (): I18nValue => useContext(Ctx);

/**
 * Holds the language. The first paint waits only when the saved language is not English (one small chunk); switching loads the new catalogue FIRST and
 * then re-creates the tree below (`key`), so a language change is one clean render and never a mix of two languages. Tests start in English, synchronously.
 */
export function I18nProvider({ children, initial }: { children: ReactNode; initial?: LocaleCode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(() => (initial && isLocale(initial) ? initial : initialLocale()));
  const [ready, setReady] = useState(() => locale === DEFAULT_LOCALE || currentLocale() === locale);

  useEffect(() => {
    if (ready) return;
    let live = true;
    setActiveLocale(locale)
      .catch(() => {
        // The catalogue could not be loaded (offline, a stale build): English is always there.
        if (live) setLocaleState(DEFAULT_LOCALE);
      })
      .finally(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [locale, ready]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback(async (code: LocaleCode) => {
    if (!isLocale(code)) return false;
    try {
      await setActiveLocale(code);
    } catch {
      return false;
    }
    saveLocale(code);
    setLocaleState(code);
    return true;
  }, []);

  const value = useMemo(() => ({ locale, setLocale }), [locale, setLocale]);
  if (!ready) return null; // a moment, only for a saved non-English language, before the first paint
  return (
    <Ctx.Provider value={value}>
      <Fragment key={locale}>{children}</Fragment>
    </Ctx.Provider>
  );
}

/**
 * Wraps the staff console: makes sure its own texts (a separate chunk) are loaded for the active language before anything is painted. Needed when
 * the console is opened from the app (the language was loaded without them); in English there is nothing to load.
 */
export function AdminTexts({ children }: { children: ReactNode }) {
  const { locale } = useLocale();
  const [ready, setReady] = useState(locale === DEFAULT_LOCALE);
  useEffect(() => {
    if (ready) return;
    let live = true;
    loadAdmin(locale)
      .catch(() => undefined) // English is always there
      .finally(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [locale, ready]);
  return ready ? <>{children}</> : null;
}
