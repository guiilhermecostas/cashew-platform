import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

/**
 * Phone numbers are validated against each country's real numbering plan (Google's libphonenumber metadata) and
 * stored in E.164 (`+14155550134`). The same function runs in the browser (instant feedback) and on the server
 * (the authority) so both sides always agree.
 *
 * Input must carry a country calling code ("+" or "00" prefix). Extensions are rejected. Returns null when invalid.
 */
export function normalizePhone(input: string): string | null {
  const raw = input.trim();
  if (!raw || raw.length > 40) return null;
  const international = raw.startsWith('00') ? `+${raw.slice(2)}` : raw;
  if (!international.startsWith('+')) return null;
  const parsed = parsePhoneNumberFromString(international);
  if (!parsed || parsed.ext || !parsed.isValid()) return null;
  return parsed.number;
}
