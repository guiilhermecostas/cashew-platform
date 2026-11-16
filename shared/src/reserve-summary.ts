import { z } from 'zod';
import { CURRENCIES } from './currency.js';

/**
 * What a merchant is told about the rolling reserve (ADR-0030): ONLY the total held back from live sales, per currency. Kept apart from the staff
 * contract in reserves.ts so the merchant screens (loaded at start-up) do not carry the staff schemas.
 */
export const RetainedSummarySchema = z.object({
  data: z.array(z.object({ currency: z.enum(CURRENCIES), retained: z.number().int() })),
});
export type RetainedSummaryDto = z.infer<typeof RetainedSummarySchema>;
