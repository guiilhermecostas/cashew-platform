import { z } from 'zod';
import { normalizePhone } from './phone.js';

/**
 * Any valid international phone number (checked per country by libphonenumber); output is normalised to E.164, e.g. "+14155550134".
 *
 * Lives in its OWN module on purpose (docs/performance.md): bundlers place whole modules in chunks, so a schema that depends on the phone metadata
 * (~190 kB) must not share a module with schemas the first screen uses, or the metadata would travel with every page. Keep modules that import
 * something large separate: `phone-schema.ts`, `signup.ts` and `profile.ts` are the only ones that reach `libphonenumber-js`.
 */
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
