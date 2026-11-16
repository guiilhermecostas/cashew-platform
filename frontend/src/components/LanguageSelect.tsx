import { LOCALES, prefetch, t, useLocale } from '../i18n';

/**
 * A compact language picker for pages WITHOUT the account menu (sign-in, sign-up, invitations, the hosted checkout). A native select: keyboard and
 * screen-reader friendly everywhere, and the options are named in their own language (`lang` set on each).
 */
export function LanguageSelect({ className }: { className?: string }) {
  const { locale, setLocale } = useLocale();
  return (
    <label className={`lang-select${className ? ` ${className}` : ''}`}>
      <span className="sr-only">{t('Language')}</span>
      <select
        value={locale}
        aria-label={t('Language')}
        onChange={(e) => void setLocale(e.target.value as typeof locale)}
        onFocus={() => LOCALES.forEach((l) => prefetch(l.code))}
        onPointerEnter={() => LOCALES.forEach((l) => prefetch(l.code))}
      >
        {LOCALES.map((l) => (
          <option key={l.code} value={l.code} lang={l.code}>
            {l.short} · {l.label}
          </option>
        ))}
      </select>
    </label>
  );
}
