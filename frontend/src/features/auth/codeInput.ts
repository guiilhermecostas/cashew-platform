import { SIGNUP_CODE_LENGTH } from '@cashew/shared';

/** Keeps digits only, at most one code's worth ("123 456" → "123456"). */
export const digitsOnly = (v: string) => v.replace(/\D/g, '').slice(0, SIGNUP_CODE_LENGTH);

/** "123456" → "123 456" (the space is cosmetic; the API only ever receives the digits). */
export const groupCode = (digits: string) => (digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits);

/** First standalone 6-digit run in a text (used by the dev mailbox to highlight the code). */
export const findCode = (text: string): string | null => /(?<!\d)\d{6}(?!\d)/.exec(text)?.[0] ?? null;

/** Whole seconds from now until an ISO time (never negative). */
export const secondsUntil = (iso: string, now = Date.now()) => Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000));
