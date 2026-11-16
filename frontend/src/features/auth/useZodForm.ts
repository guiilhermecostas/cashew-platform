import type { ZodType } from 'zod';
import { tServer } from '../../i18n/runtime';

/** Runs a Zod schema and returns `{ data }` or `{ errors }` keyed by the first path segment (first message wins). */
export function validate<T>(
  schema: ZodType<T>,
  input: unknown,
): { data: T; errors?: undefined } | { data?: undefined; errors: Record<string, string> } {
  const r = schema.safeParse(input);
  if (r.success) return { data: r.data };
  const errors: Record<string, string> = {};
  for (const i of r.error.issues) {
    const k = String(i.path[0] ?? '_');
    errors[k] ??= tServer(i.message); // the schemas live in shared (English): shown in the language of the screen
  }
  return { errors };
}
