import { z } from 'zod';
import { normalizeBrTaxId, normalizeCnpj, normalizeCpf } from './pix.js';

/**
 * Pix KEYS, the destination of a Pix withdrawal (ADR-0034): the five kinds the Brazilian central bank's directory knows. One function normalises each kind to the
 * canonical text that is hashed, encrypted and sent to the bank, one function masks it for screens, and the schemas below validate a typed key per kind: the
 * type the merchant picks decides how the key is read, and a key that does not fit its type is refused (a CPF is never accepted as a phone number).
 * Pure functions, no I/O; the server and the web app use the same ones.
 */
export const PIX_KEY_TYPES = ['cpf', 'cnpj', 'email', 'phone', 'random'] as const;
export const PixKeyTypeSchema = z.enum(PIX_KEY_TYPES);
export type PixKeyType = z.infer<typeof PixKeyTypeSchema>;
export const isPixKeyType = (v: string): v is PixKeyType => (PIX_KEY_TYPES as readonly string[]).includes(v);

export const PIX_KEY_TYPE_LABEL: Record<PixKeyType, string> = {
  cpf: 'CPF',
  cnpj: 'CNPJ',
  email: 'E-mail',
  phone: 'Mobile phone',
  random: 'Random key',
};

const EVP = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** An e-mail as the directory takes it: at most 77 characters, one `@`, a dot in the domain, no spaces or control characters. */
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * The area codes (DDD) Brazil actually has. A number is only taken as a phone when its area code exists: an 11-digit CPF whose first two digits are not an area
 * code can never pass for a mobile number (and one that does is the sender's mistake to avoid by choosing the right type).
 */
const BR_AREA_CODES = new Set(
  [
    11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55,
    61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99,
  ].map(String),
);

/** A Brazilian phone number as a Pix key: `+55`, a real area code and 8 or 9 digits (9 starts with 9). `+55` / `55` / `0055` in front is optional. Returns `+5511912345678`. */
export function normalizePixPhone(input: string): string | null {
  const digits = input.trim().replace(/[\s.\-()]/g, '');
  const m = /^(?:\+55|0055|55)?([1-9][1-9])(9\d{8}|[2-5]\d{7})$/.exec(digits);
  return m && BR_AREA_CODES.has(m[1]!) ? `+55${m[1]}${m[2]}` : null;
}

/** The canonical form of a key of the given type, or null when it is not one. CPF/CNPJ: digits (and letters of a CNPJ) only, checksums verified. */
export function normalizePixKey(type: PixKeyType, input: string): string | null {
  if (typeof input !== 'string' || input.length === 0 || input.length > 100) return null;
  switch (type) {
    case 'cpf':
      return normalizeCpf(input);
    case 'cnpj':
      return normalizeCnpj(input);
    case 'email': {
      const e = input.trim().toLowerCase();
      return e.length <= 77 && EMAIL.test(e) ? e : null;
    }
    case 'phone':
      return normalizePixPhone(input);
    case 'random': {
      const k = input.trim().toLowerCase();
      return EVP.test(k) ? k : null;
    }
  }
}

/** What a key LOOKS like to somebody who is not meant to read it all: enough for its owner to recognise it, never the whole of it. */
export function maskPixKey(type: PixKeyType, key: string): string {
  switch (type) {
    case 'cpf':
      return key.length === 11 ? `•••.${key.slice(3, 6)}.${key.slice(6, 9)}-••` : '•••';
    case 'cnpj':
      return key.length === 14 ? `••.•••.${key.slice(5, 8)}/${key.slice(8, 12)}-••` : '•••';
    case 'email': {
      const at = key.lastIndexOf('@');
      return at > 0 ? `${key.slice(0, 1)}•••${key.slice(at)}` : '•••';
    }
    case 'phone':
      return key.length >= 12 ? `${key.slice(0, 5)}••••${key.slice(-4)}` : '•••';
    case 'random':
      return key.length === 36 ? `${key.slice(0, 8)}…${key.slice(-4)}` : '•••';
  }
}
/** `Pix · CPF · •••.456.789-••`: the line a list shows. */
export const maskedPixLabel = (type: PixKeyType, key: string): string => `Pix · ${PIX_KEY_TYPE_LABEL[type]} · ${maskPixKey(type, key)}`;

const MESSAGE: Record<PixKeyType, string> = {
  cpf: 'Enter a valid CPF',
  cnpj: 'Enter a valid CNPJ',
  email: 'Enter a valid e-mail address',
  phone: 'Enter a Brazilian phone number with area code, e.g. (11) 91234-5678',
  random: 'Enter the random key as it appears in your bank app (36 characters)',
};

/** A key and its type, as typed. The result carries the canonical key. Strict: no other field is accepted. */
export const PixKeySchema = z
  .object({ keyType: PixKeyTypeSchema, key: z.string({ required_error: 'Enter the Pix key' }).trim().min(1, 'Enter the Pix key').max(100) })
  .strict()
  .superRefine((v, ctx) => {
    if (normalizePixKey(v.keyType, v.key) === null) ctx.addIssue({ code: 'custom', path: ['key'], message: MESSAGE[v.keyType] });
  })
  .transform((v) => ({ keyType: v.keyType, key: normalizePixKey(v.keyType, v.key)! }));
export type PixKey = z.infer<typeof PixKeySchema>;

/** Guess the type of a pasted key (the form preselects it; the person can change it): the checksum decides CPF/CNPJ, never the length alone. */
export function guessPixKeyType(input: string): PixKeyType | null {
  const t = input.trim();
  if (EVP.test(t.toLowerCase())) return 'random';
  if (t.includes('@')) return normalizePixKey('email', t) ? 'email' : null;
  if (/^\+/.test(t)) return normalizePixPhone(t) ? 'phone' : null;
  const tax = normalizeBrTaxId(t);
  if (tax) return tax.kind;
  return normalizePixPhone(t) ? 'phone' : null;
}
