import type { NotificationItem, NotificationPageDto } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { Errors } from '../../lib/errors.js';
import { decodeCursor, pageOf } from '../payments/cursor.js';

interface Row {
  id: string;
  title: string;
  body: string;
  kind: NotificationItem['kind'];
  link: string | null;
  created_at: string;
  read_at: string | null;
}
const toItem = (r: Row): NotificationItem => ({
  id: r.id,
  title: r.title,
  body: r.body,
  kind: r.kind,
  link: r.link,
  createdAt: r.created_at,
  read: !!r.read_at,
});

/** A notification is visible while it is sent, not deleted and not expired. */
const VISIBLE = "n.status = 'sent' AND (n.expires_at IS NULL OR n.expires_at > ?)";

/**
 * The bell of ONE account, newest first. The account always comes from the session (never from the request): another account's rows cannot be
 * reached by any parameter. The author, the audience and the other recipients are never part of the answer.
 */
export async function listForAccount(ctx: Ctx, accountId: string, q: { limit: number; cursor?: string }): Promise<NotificationPageDto> {
  const now = new Date().toISOString();
  const cur = decodeCursor(q.cursor);
  const rows = await ctx.db.all<Row>(
    `SELECT n.id, n.title, n.body, n.kind, n.link, r.created_at, r.read_at
       FROM notification_recipients r JOIN notifications n ON n.id = r.notification_id
      WHERE r.account_id = ? AND ${VISIBLE}${cur ? ' AND (r.created_at < ? OR (r.created_at = ? AND n.id < ?))' : ''}
      ORDER BY r.created_at DESC, n.id DESC LIMIT ?`,
    accountId,
    now,
    ...(cur ? [cur.at, cur.at, cur.id] : []),
    q.limit + 1,
  );
  const { page, nextCursor } = pageOf(rows, q.limit);
  const unread = await ctx.db.one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM notification_recipients r JOIN notifications n ON n.id = r.notification_id
      WHERE r.account_id = ? AND r.read_at IS NULL AND ${VISIBLE}`,
    accountId,
    now,
  );
  return { data: page.map(toItem), nextCursor, unread: Number(unread?.n ?? 0) };
}

/** Idempotent: reading twice is fine. A notification this account never received is exactly "not found" (no hint that it exists for others). */
export async function markRead(ctx: Ctx, accountId: string, id: string): Promise<void> {
  const own = await ctx.db.one('SELECT 1 FROM notification_recipients WHERE notification_id = ? AND account_id = ?', id, accountId);
  if (!own) throw Errors.notFound('Notification not found.');
  await ctx.db.run(
    'UPDATE notification_recipients SET read_at = ? WHERE notification_id = ? AND account_id = ? AND read_at IS NULL',
    new Date().toISOString(),
    id,
    accountId,
  );
}

export async function markAllRead(ctx: Ctx, accountId: string): Promise<number> {
  const r = await ctx.db.run(
    'UPDATE notification_recipients SET read_at = ? WHERE account_id = ? AND read_at IS NULL',
    new Date().toISOString(),
    accountId,
  );
  return r.changes;
}
