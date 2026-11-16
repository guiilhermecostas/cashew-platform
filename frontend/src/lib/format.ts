import { formatMoney, type Currency } from '@cashew/shared';
import { currentLocale } from '../i18n/runtime';
import { localeInfo } from '../i18n/locales';

/**
 * Money, dates and numbers in the language of the screen. English keeps the formats it always had (dates "16 Nov 2026", numbers "1,234.5"); every other
 * language uses its own conventions through Intl. Formatters are built once per language and option set.
 */
const cache = new Map<string, Intl.DateTimeFormat | Intl.NumberFormat | Intl.RelativeTimeFormat>();
const memo = <T extends Intl.DateTimeFormat | Intl.NumberFormat | Intl.RelativeTimeFormat>(key: string, make: () => T): T => {
  let f = cache.get(key) as T | undefined;
  if (!f) cache.set(key, (f = make()));
  return f;
};

/** `Intl.DateTimeFormat` for the active language (use this instead of `new Intl.DateTimeFormat('en-GB', …)`). */
export const dateFormatter = (opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
  const loc = localeInfo(currentLocale()).date;
  return memo(`d|${loc}|${JSON.stringify(opts)}`, () => new Intl.DateTimeFormat(loc, opts));
};
/** `Intl.NumberFormat` for the active language (use this instead of `new Intl.NumberFormat('en-US', …)`). */
export const numberFormatter = (opts: Intl.NumberFormatOptions = {}): Intl.NumberFormat => {
  const loc = localeInfo(currentLocale()).number;
  return memo(`n|${loc}|${JSON.stringify(opts)}`, () => new Intl.NumberFormat(loc, opts));
};

/** 12345 → "$123.45" in English, "US$ 123,45" in Portuguese (amounts are integer minor units). */
export function money(minor: number, currency: Currency, opts: { compact?: boolean; signed?: boolean } = {}): string {
  if (currentLocale() === 'en') return formatMoney(minor, currency, opts);
  const major = minor / 100;
  return numberFormatter({
    style: 'currency',
    currency,
    ...(opts.compact && Math.abs(major) >= 10_000 ? { notation: 'compact', maximumFractionDigits: 1 } : {}),
    ...(opts.signed ? { signDisplay: 'exceptZero' } : {}),
  }).format(major);
}

export const formatDate = (iso: string | Date) => dateFormatter({ day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
export const formatDateTime = (iso: string | Date) =>
  dateFormatter({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export function formatRelative(iso: string | Date, now = Date.now()): string {
  const diff = (new Date(iso).getTime() - now) / 1000;
  const loc = currentLocale() === 'en' ? 'en' : localeInfo(currentLocale()).date;
  const rtf = memo(`r|${loc}`, () => new Intl.RelativeTimeFormat(loc, { numeric: 'auto' }));
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return formatDate(iso);
}

export const formatNumber = (n: number) => numberFormatter().format(n);
export const initials = (first: string, last = '') => `${first.trim()[0] ?? ''}${last.trim()[0] ?? ''}`.toUpperCase() || '?';
/** 90 → "1:30" */
export const mmss = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
/** "kyc_status" / "in_progress" → "In progress" (the English label of a status code; pass the result through `t()` where it is shown). */
export const humanize = (s: string) => {
  const t = s.replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};
