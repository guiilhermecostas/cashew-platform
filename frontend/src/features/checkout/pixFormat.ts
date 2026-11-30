/**
 * Small, pure helpers of the Pix screens: input masks for the CPF / CNPJ and the mobile number, and the countdown. The server does the real validation;
 * these only make what the customer types easier to read and to check.
 */

/** Digits and letters only, upper-case (the CNPJ may contain letters since 2026), at most 14 characters. */
const alnum = (raw: string): string =>
  raw
    .replace(/[^0-9A-Za-z]/g, '')
    .toUpperCase()
    .slice(0, 14);

/**
 * `123.456.789-09` for up to 11 digits (a CPF), `12.345.678/0001-95` once it has more or contains a letter (a CNPJ). Progressive: a half-typed number is
 * formatted as far as it goes, so the field never shows a dangling separator.
 */
export function maskTaxId(raw: string): string {
  const v = alnum(raw);
  if (v.length <= 11 && /^\d*$/.test(v)) {
    const head = [v.slice(0, 3), v.slice(3, 6), v.slice(6, 9)].filter(Boolean).join('.');
    return head + (v.length > 9 ? `-${v.slice(9)}` : '');
  }
  const head = [v.slice(0, 2), v.slice(2, 5), v.slice(5, 8)].filter(Boolean).join('.');
  return head + (v.length > 8 ? `/${v.slice(8, 12)}` : '') + (v.length > 12 ? `-${v.slice(12)}` : '');
}

/** `(11) 91234-5678`, progressive. A leading country code (+55 / 55) is dropped when what follows is long enough to be a number with area code. */
export function maskMobile(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('55') && d.length > 11) d = d.slice(2);
  d = d.slice(0, 11);
  if (!d) return '';
  const area = d.slice(0, 2);
  const rest = d.slice(2);
  if (!rest) return d.length === 2 ? `(${area}` : `(${d}`;
  return `(${area}) ${rest.slice(0, 5)}${rest.length > 5 ? `-${rest.slice(5)}` : ''}`;
}

/** `m:ss`, or `h:mm:ss` from one hour up (a Pix code lasts a day). */
export function clockLong(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
