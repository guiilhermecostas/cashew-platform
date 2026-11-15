import { z } from 'zod';
import { phoneSchema } from './phone-schema.js';
import { nameSchema } from './validators.js';

/** Body of `PATCH /api/account/profile`. Its own module because it needs the phone metadata (see phone-schema.ts). */
export const UpdateProfileRequestSchema = z.object({ firstName: nameSchema, lastName: nameSchema, phone: phoneSchema }).strict();
