import { z } from 'zod';

/**
 * Payment search vocabulary shared by the API (which does the matching) and the dashboard (which validates input, highlights matches
 * and builds the date range). Pure functions only: no I/O, no time zone logic.
 */

/** Longest search text accepted (characters, after trimming). */
export const PAYMENT_SEARCH_MAX_LENGTH = 100;
/** Words are AND-ed; more than this many is refused (each word adds a clause to the query). */
export const PAYMENT_SEARCH_MAX_TERMS = 6;
/** Widest "created" range, in calendar days (leap year). The API allows one extra day of slack for daylight-saving shifts. */
export const PAYMENT_MAX_RANGE_DAYS = 366;
/** The list reports an exact total up to this many matches, then says "this many or more". */
export const PAYMENT_TOTAL_CAP = 1000;

/** Network / wallet filter. `visa` and `mastercard` are card networks (method = card); legacy methods are not offered as filters. */
export const PAYMENT_FILTER_METHODS = ['visa', 'mastercard', 'apple_pay', 'google_pay', 'mbway', 'pix'] as const;
export const PaymentFilterMethodSchema = z.enum(PAYMENT_FILTER_METHODS);
export type PaymentFilterMethod = z.infer<typeof PaymentFilterMethodSchema>;

/** C0/C1 control characters, DEL and the Unicode line/paragraph separators: never part of a search. */
export function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029) return true;
  }
  return false;
}

/** Whitespace-separated words of a search text, in order. */
export const splitSearchTerms = (q: string): string[] => q.split(/\s+/).filter(Boolean);

/** Lower-case and strip accents ("Café" → "cafe") so "garcía" finds "garcia". Not a security boundary: matching only. */
export const foldSearchText = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();

/** One search text: trimmed, 1–100 characters, no control characters, at most 6 words. */
export const PaymentSearchSchema = z
  .string()
  .trim()
  .min(1, 'Enter something to search for')
  .max(PAYMENT_SEARCH_MAX_LENGTH, `Use at most ${PAYMENT_SEARCH_MAX_LENGTH} characters`)
  .refine((s) => !hasControlChars(s), 'Remove special characters from the search')
  .refine((s) => splitSearchTerms(s).length <= PAYMENT_SEARCH_MAX_TERMS, `Use at most ${PAYMENT_SEARCH_MAX_TERMS} words`);
