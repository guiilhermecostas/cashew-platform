import type { AdminAuditEventDto, AdminListAuditQuery } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { Errors } from '../../lib/errors.js';
import { ACCOUNT_ID } from './query.js';

interface Row {
  id: number;
  ts: string;
  type: string;
  account_id: string | null;
  user_id: string | null;
  ip: string | null;
  meta: string | null;
}

const DIGITS = /^\d{1,18}$/;
const encode = (id: number) => Buffer.from(String(id)).toString('base64url');
function decode(raw: string | undefined): string | null {
  if (!raw) return null;
  const v = Buffer.from(raw, 'base64url').toString('utf8');
  if (!DIGITS.test(v)) throw Errors.validation('Invalid cursor.', { cursor: 'Invalid cursor' });
  return v;
}

const parseMeta = (s: string | null): Record<string, unknown> | null => {
  if (!s) return null;
  try {
    const v: unknown = JSON.parse(s);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** The audit trail, newest first. `type` is an exact event type, or a family when it ends with a dot ("admin."). Never includes the hash chain itself. */
export async function listAudit(ctx: Ctx, q: AdminListAuditQuery) {
  const params: (string | number)[] = [];
  let where = 'TRUE';
  if (q.type) {
    where += q.type.endsWith('.') ? ' AND starts_with(type, ?)' : ' AND type = ?';
    params.push(q.type);
  }
  if (q.accountId) {
    if (!ACCOUNT_ID.test(q.accountId)) throw Errors.validation('Check the filters.', { accountId: 'Not a valid account id' });
    where += ' AND account_id = ?';
    params.push(q.accountId);
  }
  const before = decode(q.cursor);
  if (before) {
    where += ' AND id < ?';
    params.push(before);
  }
  params.push(q.limit + 1);
  const rows = await ctx.db.all<Row>(
    `SELECT id, ts, type, account_id, user_id, ip, meta FROM audit_log WHERE ${where} ORDER BY id DESC LIMIT ?`,
    ...params,
  );
  const page = rows.slice(0, q.limit);
  const data: AdminAuditEventDto[] = page.map((r) => ({
    id: Number(r.id),
    ts: r.ts,
    type: r.type,
    accountId: r.account_id,
    userId: r.user_id,
    ip: r.ip,
    meta: parseMeta(r.meta),
  }));
  return { data, nextCursor: rows.length > q.limit && page.length ? encode(Number(page[page.length - 1]!.id)) : null };
}
