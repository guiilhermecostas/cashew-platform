import { MBWAY_EUR_ONLY_MESSAGE } from '@cashew/shared';
import type { ZodTypeAny, z } from 'zod';
import { AppError, parse } from '../../lib/errors.js';

/**
 * `parse`, with the MB WAY validation problems answered under their own error codes (so an integration can react to them without reading text):
 * `mbway_phone_invalid`, `mbway_tax_id_invalid`, `mbway_currency_must_be_eur`. Everything else stays a plain `validation_error` with its `fields`.
 */
export function parseWithMbwayCodes<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  try {
    return parse(schema, data);
  } catch (e) {
    if (e instanceof AppError && e.code === 'validation_error' && e.fields) {
      const f = e.fields;
      if (f.currency === MBWAY_EUR_ONLY_MESSAGE) throw new AppError('mbway_currency_must_be_eur', MBWAY_EUR_ONLY_MESSAGE, 400, f);
      const phone = f['customer.phone'] ?? f.phone;
      if (phone) throw new AppError('mbway_phone_invalid', phone, 400, f);
      const tax = f['customer.taxId'] ?? f.taxId;
      if (tax) throw new AppError('mbway_tax_id_invalid', tax, 400, f);
    }
    throw e;
  }
}
