import type { AdminOwnerDto } from '@cashew/shared';
import { Errors } from '../../lib/errors.js';
import { decodeCursor, encodeCursor } from '../payments/cursor.js';

/** Shapes of the identifiers the console accepts. Anything else is refused before it reaches the database. */
export const ACCOUNT_ID = /^acct_[A-Za-z0-9_-]{16,40}$/;
export const BANK_ID = /^bank_[A-Za-z0-9_-]{16,40}$/;
export const DOC_ID = /^doc_[A-Za-z0-9_-]{16,40}$/;
export const FEE_ID = /^fee_[A-Za-z0-9_-]{3,40}$/;
export const USER_ID = /^usr_[A-Za-z0-9_-]{16,40}$/;
export const STAFF_ID = /^stf_[A-Za-z0-9_-]{16,40}$/;
export const NOTIF_ID = /^ntf_[A-Za-z0-9_-]{16,40}$/;
export const CAMPAIGN_ID = /^cmp_[A-Za-z0-9_-]{16,40}$/;
export const INVITE_ID = /^inv_[A-Za-z0-9_-]{16,40}$/;

/** A path parameter of the expected shape, or the same 404 as an unknown record (no hint about what exists). */
export function idParam(raw: unknown, shape: RegExp, what = 'Not found.'): string {
  if (typeof raw !== 'string' || !shape.test(raw)) throw Errors.notFound(what);
  return raw;
}

/** `%`-wrapped, lower-cased LIKE pattern for a "contains" search: the user's `%`, `_` and `\` are matched literally (use with ESCAPE '\'). */
export const likeContains = (q: string): string => `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** First user of an account = its owner. LATERAL join: one row per account, whatever the number of users. Alias `a` = accounts. */
export const OWNER_JOIN = `JOIN LATERAL (
    SELECT id, first_name, last_name, email, phone, email_verified_at, mfa_enabled_at, last_login_at, created_at
      FROM users WHERE account_id = a.id ORDER BY created_at, id LIMIT 1
  ) o ON true`;

export interface OwnerRow {
  user_id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  email_verified_at: string | null;
  mfa_enabled_at: string | null;
  last_login_at: string | null;
  user_created_at: string;
}
export const OWNER_COLUMNS = `o.id AS user_id, o.first_name, o.last_name, o.email, o.phone, o.email_verified_at, o.mfa_enabled_at,
    o.last_login_at, o.created_at AS user_created_at`;

export const fullName = (r: { first_name: string; last_name: string }) => `${r.first_name} ${r.last_name}`.trim();
export const toOwnerDto = (r: OwnerRow): AdminOwnerDto => ({
  userId: r.user_id,
  name: fullName(r),
  email: r.email,
  phone: r.phone,
  emailVerified: !!r.email_verified_at,
  mfaEnabled: !!r.mfa_enabled_at,
  lastLoginAt: r.last_login_at,
  createdAt: r.user_created_at,
});

/**
 * Keyset pagination over (sort time, id). `forward` = the order the list is read in: newest-first lists use a "less than" comparison, oldest-first
 * ones a "greater than". The cursor is opaque and strictly validated on the way back in (cursor.ts).
 */
export function keyset(
  cursor: string | undefined,
  column: string,
  idColumn: string,
  direction: 'desc' | 'asc',
): { clause: string; params: string[] } {
  const c = decodeCursor(cursor);
  if (!c) return { clause: '', params: [] };
  return { clause: ` AND (${column}, ${idColumn}) ${direction === 'desc' ? '<' : '>'} (?, ?)`, params: [c.at, c.id] };
}

/** Rows were fetched with LIMIT limit+1: the extra one only says another page exists. */
export function pageBy<T>(rows: T[], limit: number, key: (r: T) => { at: string; id: string }): { page: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return { page, nextCursor: rows.length > limit && last ? encodeCursor(key(last)) : null };
}
