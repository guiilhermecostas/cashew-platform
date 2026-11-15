import { z } from 'zod';
import { normalizePhone } from './phone.js';

// Intentional: reject ASCII control characters in user-supplied text.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export const emailSchema = z.string().trim().toLowerCase().min(3).max(254).email('Enter a valid email address');
export const passwordSchema = z.string().min(12, 'Use at least 12 characters').max(128, 'Use at most 128 characters');
export const nameSchema = z
  .string()
  .trim()
  .min(1, 'Required')
  .max(80)
  .refine((v) => !CONTROL_CHARS.test(v), 'Invalid characters');
export const shortText = (max = 120) =>
  z
    .string()
    .trim()
    .min(1, 'Required')
    .max(max)
    .refine((v) => !CONTROL_CHARS.test(v), 'Invalid characters');
export const optionalText = (max = 120) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !CONTROL_CHARS.test(v), 'Invalid characters')
    .optional();

/** Any valid international phone number (checked per country by libphonenumber); output is normalised to E.164, e.g. "+14155550134". */
export const phoneSchema = z
  .string()
  .trim()
  .max(40, 'Enter a valid phone number')
  .transform((v, ctx) => {
    const e164 = normalizePhone(v);
    if (!e164) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a valid phone number for the selected country' });
      return z.NEVER;
    }
    return e164;
  });

export const totpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit code');
/** Either a 6-digit TOTP code or a backup code like "k3x9-q7m2-p4wd-h8ns". */
export const mfaCodeSchema = z
  .string()
  .trim()
  .min(6)
  .max(24)
  .regex(/^[A-Za-z0-9-]+$/, 'Invalid code');

/** ISO date (YYYY-MM-DD) that is a real calendar date and a plausible birth date (18+). */
export const birthDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return false;
    const age = (Date.now() - d.getTime()) / (365.25 * 86400000);
    return age >= 18 && age <= 120;
  }, 'You must be at least 18 years old');

export const httpsUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((u) => u.startsWith('https://'), 'URL must start with https://');
