import type { AdminNotificationDto, Audience, NotificationCompose } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { accountFilter, countAccounts, parseAudience } from '../engagement/audience.js';
import { decodeCursor, pageOf } from '../payments/cursor.js';

interface Row {
  id: string;
  title: string;
  body: string;
  kind: AdminNotificationDto['kind'];
  link: string | null;
  status: AdminNotificationDto['status'];
  audience: string;
  expires_at: string | null;
  created_by: string | null;
  created_at: string;
  sent_at: string | null;
  recipients: number;
  author: string | null;
  read_count: number;
}

const SELECT = `SELECT n.id, n.title, n.body, n.kind, n.link, n.status, n.audience, n.expires_at, n.created_by, n.created_at, n.sent_at, n.recipients,
       (SELECT name FROM staff_users s WHERE s.id = n.created_by) AS author,
       (SELECT COUNT(*) FROM notification_recipients r WHERE r.notification_id = n.id AND r.read_at IS NOT NULL) AS read_count
  FROM notifications n`;

const toDto = (r: Row): AdminNotificationDto => ({
  id: r.id,
  title: r.title,
  body: r.body,
  kind: r.kind,
  link: r.link,
  status: r.status,
  audience: parseAudience(r.audience),
  expiresAt: r.expires_at,
  createdAt: r.created_at,
  sentAt: r.sent_at,
  createdBy: r.created_by ? (r.author ?? 'Staff') : 'System',
  recipients: Number(r.recipients),
  read: Number(r.read_count),
});

const future = (iso: string | null) => {
  if (iso && Date.parse(iso) <= Date.now())
    throw Errors.validation('The expiry must be in the future.', { expiresAt: 'Must be in the future' });
};

/** What staff composed and sent (system notices, raised by the platform, are not listed: they are per account, not campaigns). */
export async function listNotifications(ctx: Ctx, q: { limit: number; cursor?: string }) {
  const cur = decodeCursor(q.cursor);
  const rows = await ctx.db.all<Row>(
    `${SELECT} WHERE n.created_by IS NOT NULL AND n.status <> 'deleted'${cur ? ' AND (n.created_at < ? OR (n.created_at = ? AND n.id < ?))' : ''}
      ORDER BY n.created_at DESC, n.id DESC LIMIT ?`,
    ...(cur ? [cur.at, cur.at, cur.id] : []),
    q.limit + 1,
  );
  const { page, nextCursor } = pageOf(rows, q.limit);
  return { data: page.map(toDto), nextCursor };
}

const load = async (ctx: Ctx, id: string): Promise<Row> => {
  const r = await ctx.db.one<Row>(`${SELECT} WHERE n.id = ? AND n.created_by IS NOT NULL AND n.status <> 'deleted'`, id);
  if (!r) throw Errors.notFound('Notification not found.');
  return r;
};

export async function createNotification(ctx: Ctx, staffId: string, body: NotificationCompose): Promise<AdminNotificationDto> {
  future(body.expiresAt);
  const id = newId('ntf');
  await ctx.db.run(
    "INSERT INTO notifications (id, title, body, kind, link, status, audience, expires_at, created_by, created_at) VALUES (?,?,?,?,?,'draft',?,?,?,?)",
    id,
    body.title,
    body.body,
    body.kind,
    body.link,
    JSON.stringify(body.audience),
    body.expiresAt,
    staffId,
    new Date().toISOString(),
  );
  await ctx.audit.record('admin.notification.created', {}, { staffId, notificationId: id });
  return toDto(await load(ctx, id));
}

/** Only a draft can be edited: what was sent is history. */
export async function updateNotification(ctx: Ctx, staffId: string, id: string, body: NotificationCompose): Promise<AdminNotificationDto> {
  future(body.expiresAt);
  const r = await ctx.db.run(
    "UPDATE notifications SET title = ?, body = ?, kind = ?, link = ?, audience = ?, expires_at = ? WHERE id = ? AND status = 'draft' AND created_by IS NOT NULL",
    body.title,
    body.body,
    body.kind,
    body.link,
    JSON.stringify(body.audience),
    body.expiresAt,
    id,
  );
  if (r.changes !== 1) {
    await load(ctx, id); // 404 when it does not exist
    throw Errors.conflict('Only a draft can be edited.');
  }
  await ctx.audit.record('admin.notification.updated', {}, { staffId, notificationId: id });
  return toDto(await load(ctx, id));
}

/** Soft delete: the notification disappears from every bell at once (recipient rows stay for the record). */
export async function deleteNotification(ctx: Ctx, staffId: string, id: string): Promise<void> {
  const r = await ctx.db.run(
    "UPDATE notifications SET status = 'deleted' WHERE id = ? AND created_by IS NOT NULL AND status <> 'deleted'",
    id,
  );
  if (r.changes !== 1) throw Errors.notFound('Notification not found.');
  await ctx.audit.record('admin.notification.deleted', {}, { staffId, notificationId: id });
}

export const audienceCount = (ctx: Ctx, a: Audience) => countAccounts(ctx.db, a);

/**
 * Sends a draft: the audience is resolved NOW into one row per account, in the same transaction that marks it sent. The exact count the staff
 * member confirmed must still be the count (the audience may have changed since the screen was opened), and a second click finds it already sent.
 */
export async function sendNotification(
  ctx: Ctx,
  staffId: string,
  id: string,
  confirmCount: number,
  actor: { ip: string | null; userAgent: string | null },
): Promise<AdminNotificationDto> {
  await ctx.db.tx(async () => {
    const n = await ctx.db.one<{ status: string; audience: string }>(
      'SELECT status, audience FROM notifications WHERE id = ? AND created_by IS NOT NULL FOR UPDATE',
      id,
    );
    if (!n || n.status === 'deleted') throw Errors.notFound('Notification not found.');
    if (n.status !== 'draft') throw Errors.conflict('This notification was already sent.');
    const audience = parseAudience(n.audience);
    const now = await countAccounts(ctx.db, audience);
    if (now !== confirmCount)
      throw Errors.conflict(`The audience changed: it is ${now} account${now === 1 ? '' : 's'} now. Review and confirm again.`);
    if (now === 0) throw Errors.validation('Nobody matches this audience.');
    const at = new Date().toISOString();
    const { where, params } = accountFilter(audience);
    await ctx.db.run(
      `INSERT INTO notification_recipients (notification_id, account_id, created_at) SELECT ?, a.id, ? FROM accounts a WHERE ${where} ON CONFLICT DO NOTHING`,
      id,
      at,
      ...(params as never[]),
    );
    await ctx.db.run("UPDATE notifications SET status = 'sent', sent_at = ?, recipients = ? WHERE id = ?", at, now, id);
    await ctx.audit.record('admin.notification.sent', { ...actor }, { staffId, notificationId: id, recipients: now });
  });
  return toDto(await load(ctx, id));
}
