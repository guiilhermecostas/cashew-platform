import type { ErrorCode } from '@cashew/shared';
import type { ZodError, ZodTypeAny, z } from 'zod';

/** Throw this from anywhere; the global error handler turns it into the standard error envelope. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly status = 400,
    public readonly fields?: Record<string, string>,
    public readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}
export const Errors = {
  unauthorized: (m = 'Please sign in to continue.') => new AppError('unauthorized', m, 401),
  forbidden: (m = 'You do not have access to this resource.') => new AppError('forbidden', m, 403),
  notFound: (m = 'Not found.') => new AppError('not_found', m, 404),
  conflict: (m: string) => new AppError('conflict', m, 409),
  validation: (m = 'Please check the highlighted fields.', fields?: Record<string, string>) =>
    new AppError('validation_error', m, 400, fields),
};

export function zodFields(err: ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of err.issues) {
    const key = i.path.join('.') || '_';
    if (!(key in out)) out[key] = i.message;
  }
  return out;
}

/** Parse untrusted input with a Zod schema or throw a 400 validation error. Unknown keys are rejected by `.strict()` schemas. */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw Errors.validation('Please check the highlighted fields.', zodFields(r.error));
  return r.data;
}
