import { useEffect } from 'react';
import { t } from '../../i18n';

/** Tab title of the console: a fixed section name only, never a person, an e-mail address or an id. */
export function useAdminTitle(section: string) {
  useEffect(() => {
    const prev = document.title;
    document.title = t('{section} · Staff console', { section });
    return () => {
      document.title = prev;
    };
  }, [section]);
}

/** While the console is on screen, ask search engines to keep it out of their index; the tag is removed again on leave. */
export function useNoIndex() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    meta.setAttribute('data-admin-noindex', '');
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}

/** Start of the local calendar day for a `YYYY-MM-DD` value (what a date input yields), as an ISO instant; `plusDays` for an exclusive end. */
export function localDayToIso(day: string, plusDays = 0): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + plusDays);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
