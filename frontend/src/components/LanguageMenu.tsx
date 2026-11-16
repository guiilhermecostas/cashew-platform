import { LOCALES, localeInfo, prefetch, t, useLocale } from '../i18n';
import { MenuItem, MenuLabel, MenuSeparator } from './ui';

/**
 * The language of the screen, in the account menu: a chip with the current language beside the person ("EN"), and, when it is opened, the list of
 * languages. Choosing one loads its texts first and then switches the whole screen at once (see i18n/I18nProvider).
 */
export function LanguageChip({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { locale } = useLocale();
  return (
    <button
      type="button"
      role="menuitem"
      className="lang-chip"
      aria-expanded={open}
      aria-label={t('Language: {language}. Change language', { language: localeInfo(locale).label })}
      title={t('Language')}
      onClick={onToggle}
      onPointerEnter={() => LOCALES.forEach((l) => prefetch(l.code))}
      onFocus={() => LOCALES.forEach((l) => prefetch(l.code))}
    >
      {localeInfo(locale).short}
    </button>
  );
}

export function LanguageList({ open }: { open: boolean }) {
  const { locale, setLocale } = useLocale();
  if (!open) return null;
  return (
    <>
      <MenuLabel>{t('Language')}</MenuLabel>
      {LOCALES.map((l) => (
        <MenuItem key={l.code} keepOpen checked={l.code === locale} onSelect={() => void setLocale(l.code)}>
          <span lang={l.code}>{l.label}</span> <span className="muted small">{l.short}</span>
        </MenuItem>
      ))}
      <MenuSeparator />
    </>
  );
}
