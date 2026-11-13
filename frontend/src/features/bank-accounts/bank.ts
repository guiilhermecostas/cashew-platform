import { isValidIban, isValidRoutingNumber } from '@cashew/shared';

/** "de89 3704…" → "DE89 3704 0044 …" (display grouping, uppercase, no stray characters). */
export function formatIban(raw: string): string {
  const compact = raw
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 34);
  return compact.replace(/(.{4})/g, '$1 ').trim();
}
export const compactIban = (v: string) => v.replace(/\s/g, '').toUpperCase();

export type FieldCheck = { state: 'empty' | 'incomplete' | 'valid' | 'invalid'; message?: string };

/** Live feedback while typing. Nothing is called "invalid" until the value is long enough to be a complete IBAN. */
export function checkIban(v: string): FieldCheck {
  const c = compactIban(v);
  if (!c) return { state: 'empty' };
  if (!/^[A-Z]{0,2}\d{0,2}[A-Z0-9]*$/.test(c))
    return { state: 'invalid', message: 'An IBAN starts with 2 letters and 2 digits, then letters and digits only.' };
  if (c.length < 15) return { state: 'incomplete' };
  return isValidIban(c)
    ? { state: 'valid' }
    : { state: 'invalid', message: 'This IBAN is not valid. Check it for typos — the checksum does not match.' };
}

export function checkRouting(v: string): FieldCheck {
  const c = v.trim();
  if (!c) return { state: 'empty' };
  if (!/^\d*$/.test(c)) return { state: 'invalid', message: 'Routing numbers contain digits only.' };
  if (c.length < 9) return { state: 'incomplete' };
  if (c.length > 9) return { state: 'invalid', message: 'A routing number has exactly 9 digits.' };
  return isValidRoutingNumber(c)
    ? { state: 'valid' }
    : { state: 'invalid', message: 'This routing number is not valid. Check it for typos.' };
}

/** The legal name entered in verification, as the suggested account holder. */
export const holderFromKyc = (d: Record<string, string> | null): string =>
  d ? d.legalName || [d.legalFirstName, d.legalLastName].filter(Boolean).join(' ') : '';
