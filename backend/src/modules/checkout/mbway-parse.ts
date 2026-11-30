import { BRL_PIX_ONLY_MESSAGE, MBWAY_EUR_ONLY_MESSAGE, PIX_BRL_ONLY_MESSAGE } from '@cashew/shared';
import type { ZodTypeAny, z } from 'zod';
import { AppError, parse } from '../../lib/errors.js';

/** Is this request body about Pix (BRL, or Pix asked for)? Decides which family of error codes a bad `customer` gets. */
const isPixBody = (data: unknown): boolean => {
  if (!data || typeof data !== 'object') return false;
  const d = data as { currency?: unknown; paymentMethod?: unknown; paymentMethods?: unknown };
  return (
    (typeof d.currency === 'string' && d.currency.trim().toUpperCase() === 'BRL') ||
    d.paymentMethod === 'pix' ||
    (Array.isArray(d.paymentMethods) && d.paymentMethods.includes('pix'))
  );
};

/**
 * `parse`, with the MB WAY and Pix validation problems answered under their own error codes (so an integration can react to them without reading text):
 * `mbway_phone_invalid`, `mbway_tax_id_invalid`, `mbway_currency_must_be_eur`, `pix_phone_invalid`, `pix_tax_id_invalid`, `pix_currency_must_be_brl`,
 * `brl_requires_pix`. Everything else stays a plain `validation_error` with its `fields`.
 */
export function parseWithMbwayCodes<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  try {
    return parse(schema, data);
  } catch (e) {
    if (e instanceof AppError && e.code === 'validation_error' && e.fields) {
      const f = e.fields;
      if (f.currency === MBWAY_EUR_ONLY_MESSAGE) throw new AppError('mbway_currency_must_be_eur', MBWAY_EUR_ONLY_MESSAGE, 400, f);
      if (f.currency === PIX_BRL_ONLY_MESSAGE) throw new AppError('pix_currency_must_be_brl', PIX_BRL_ONLY_MESSAGE, 400, f);
      if (f.currency === BRL_PIX_ONLY_MESSAGE) throw new AppError('brl_requires_pix', BRL_PIX_ONLY_MESSAGE, 400, f);
      const pix = isPixBody(data);
      const phone = f['customer.phone'] ?? f.phone;
      if (phone) throw new AppError(pix ? 'pix_phone_invalid' : 'mbway_phone_invalid', phone, 400, f);
      const tax = f['customer.taxId'] ?? f.taxId;
      if (tax) throw new AppError(pix ? 'pix_tax_id_invalid' : 'mbway_tax_id_invalid', tax, 400, f);
    }
    throw e;
  }
}

/** The same for the body of `POST /api/checkout/:id/pix` (flat fields, always Pix). */
export function parseWithPixCodes<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  try {
    return parse(schema, data);
  } catch (e) {
    if (e instanceof AppError && e.code === 'validation_error' && e.fields) {
      const f = e.fields;
      const phone = f.phone;
      if (phone) throw new AppError('pix_phone_invalid', phone, 400, f);
      const tax = f.taxId;
      if (tax) throw new AppError('pix_tax_id_invalid', tax, 400, f);
    }
    throw e;
  }
}
