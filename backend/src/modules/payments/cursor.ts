import { Errors } from '../../lib/errors.js';

/** Keyset position (created_at, id). Opaque to clients; strictly validated on the way back in, so it can never smuggle SQL or odd values. */
export interface Cursor {
  at: string;
  id: string;
}

const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export const encodeCursor = (c: Cursor): string => Buffer.from(JSON.stringify([c.at, c.id])).toString('base64url');

export function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown;
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string' && AT.test(v[0]) && ID.test(v[1]))
      return { at: v[0], id: v[1] };
  } catch {
    /* fall through */
  }
  throw Errors.validation('Invalid cursor.', { cursor: 'Invalid cursor' });
}

/** Rows were fetched with LIMIT limit+1: the extra row only signals that another page exists. */
export function pageOf<T extends { created_at: string; id: string }>(rows: T[], limit: number): { page: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return { page, nextCursor: rows.length > limit && last ? encodeCursor({ at: last.created_at, id: last.id }) : null };
}
