import { z } from 'zod';
import { phoneSchema } from './phone-schema.js';
import { emailSchema, nameSchema, passwordSchema } from './validators.js';

/**
 * Body of step 1 of sign-up (see auth.ts for the whole flow). Its own module because it needs the phone metadata (see phone-schema.ts).
 */
export const SignupRequestSchema = z
  .object({
    firstName: nameSchema,
    lastName: nameSchema,
    email: emailSchema,
    phone: phoneSchema,
    password: passwordSchema,
    acceptTerms: z.literal(true, { errorMap: () => ({ message: 'You must accept the terms to continue' }) }),
    /** Optional and never pre-ticked: product updates by e-mail (ADR-0021). Stored with the time it was given. */
    marketingOptIn: z.boolean().optional(),
  })
  .strict();
export type SignupRequest = z.infer<typeof SignupRequestSchema>;
