/*
 * The rules for the details MB WAY needs, in ONE file that the page (quick feedback while the customer types) and server.js (the page can be
 * bypassed, so the server checks again and only its check counts) both load. They mirror the checks of the Cash.ew API; the API has the last word.
 */

/** Prefixes a Portuguese NIF can start with. */
const NIF_PREFIX = /^(?:1|2|3|45|5|6|70|71|72|74|75|77|78|79|8|90|91|98|99)/;

/** A Portuguese MOBILE number: 9 digits starting 91, 92, 93 or 96, with or without +351 / 00351. Returns "+351912345678", or null. */
export function normalizePtMobile(input) {
  const digits = String(input)
    .trim()
    .replace(/[\s.()-]/g, '');
  const match = /^(?:\+351|00351)?(9[1236]\d{7})$/.exec(digits);
  return match ? `+351${match[1]}` : null;
}

/** A Portuguese NIF: 9 digits, a known prefix and the modulo-11 check digit. Spaces and a leading "PT" are ignored. Returns the digits, or null. */
export function normalizeNif(input) {
  const digits = String(input)
    .trim()
    .replace(/^PT/i, '')
    .replace(/[\s.-]/g, '');
  if (!/^\d{9}$/.test(digits) || !NIF_PREFIX.test(digits)) return null;
  let sum = 0;
  for (let i = 0; i < 8; i += 1) sum += Number(digits[i]) * (9 - i);
  const check = 11 - (sum % 11);
  return Number(digits[8]) === (check >= 10 ? 0 : check) ? digits : null;
}

/** Portuguese VAT added on top of the price for MB WAY, in basis points (2300 = 23%). */
export const VAT_RATE_BPS = 2300;

/** { vat, total } for a price in cents. Integer maths only; half a cent rounds up. The customer pays `total`, you receive the price. */
export function mbwayVat(amount) {
  const vat = Math.floor((amount * VAT_RATE_BPS + 5000) / 10000);
  return { vat, total: amount + vat };
}

const hasControlCharacter = (text) => [...text].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

/** Checks { name, phone, taxId }. Returns { ok: true, customer } with clean values, or { ok: false, fields } with one message per wrong field. */
export function checkCustomer(input) {
  const fields = {};
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (name.length < 2 || name.length > 80 || hasControlCharacter(name)) fields.name = 'Enter your full name.';
  const phone = typeof input?.phone === 'string' ? normalizePtMobile(input.phone) : null;
  if (!phone) fields.phone = 'Enter a Portuguese mobile number, for example +351 912 345 678.';
  const taxId = typeof input?.taxId === 'string' ? normalizeNif(input.taxId) : null;
  if (!taxId) fields.taxId = 'Enter a valid Portuguese NIF (9 digits).';
  return Object.keys(fields).length > 0 ? { ok: false, fields } : { ok: true, customer: { name, phone, taxId } };
}
