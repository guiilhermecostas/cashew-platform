import type { FastifyInstance } from 'fastify';
import { AppError } from '../lib/errors.js';

/**
 * Structural checks on every parsed JSON body, before any route schema sees it (AUDIT-HTTP-03 and the `zod` advisory GHSA-mrhx-c7xc-m3w5).
 *
 *  - A NUL byte (U+0000) in any string or key is refused with 400. PostgreSQL cannot store it (the driver answers an error that used to surface as a
 *    500 after the request had already been authenticated and rate counted), and nothing legitimate contains one.
 *  - Shape limits: nesting deeper than 32 levels, more than 5 000 values in total, or an array of more than 2 000 elements is refused. The body is
 *    already capped at 100 KB; these limits keep the parser's work and memory bounded for the "huge constrained collection" class of input that the
 *    validation library is known to handle badly (its fix is a major version; see docs/runbooks/hardening-checklist.md).
 *
 * Raw-body routes (provider webhooks, file uploads) keep their own parsers and never reach the JSON walk: only plain objects and arrays are inspected.
 */
export const BODY_LIMITS = { maxDepth: 32, maxNodes: 5_000, maxArray: 2_000 } as const;

const invalid = (message: string) => new AppError('validation_error', message, 400);

/** Throws a 400 when `value` breaks one of the limits above. Iterative: a hostile nesting depth cannot overflow the stack. */
export function assertSafeJson(value: unknown): void {
  const stack: { v: unknown; depth: number }[] = [{ v: value, depth: 0 }];
  let nodes = 0;
  while (stack.length) {
    const { v, depth } = stack.pop()!;
    if (++nodes > BODY_LIMITS.maxNodes) throw invalid('The request is too complex.'); // every value counts, scalars included
    if (typeof v === 'string') {
      if (v.includes('\u0000')) throw invalid('Invalid characters in the request.');
      continue;
    }
    if (v === null || typeof v !== 'object') continue;
    if (depth >= BODY_LIMITS.maxDepth) throw invalid('The request is nested too deeply.');
    if (Array.isArray(v)) {
      if (v.length > BODY_LIMITS.maxArray) throw invalid('The request contains a list that is too long.');
      for (const x of v) stack.push({ v: x, depth: depth + 1 });
    } else {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (k.includes('\u0000')) throw invalid('Invalid characters in the request.');
        stack.push({ v: x, depth: depth + 1 });
      }
    }
  }
}

const isPlain = (b: unknown): b is object => {
  if (b === null || typeof b !== 'object' || Buffer.isBuffer(b)) return false;
  if (Array.isArray(b)) return true;
  const proto = Object.getPrototypeOf(b);
  return proto === Object.prototype || proto === null;
};

export function registerBodyGuards(app: FastifyInstance): void {
  app.addHook('preValidation', async (req) => {
    if (isPlain(req.body)) assertSafeJson(req.body);
  });
}
