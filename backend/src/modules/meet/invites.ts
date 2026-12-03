import type { MeetInviteeDto } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { newId } from '../../lib/ids.js';
import { meetInviteMail } from '../../lib/meet-mails.js';

/**
 * Letting platform users into a meeting (ADR-0039): finding them, telling them. Who may be let in is decided by the hub (named people, or everybody who is
 * signed in); this only does the looking-up and the telling. A person who cannot sign in (removed, e-mail not verified) is never listed and never mailed.
 */

/** `%`, `_` and `\` are text in a search, not wildcards. */
const likeOf = (q: string) => `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** People whose name or address contains `q`: at most 20, only users who can sign in. The staff member doing it holds full access, so the address is shown. */
export async function searchInvitees(ctx: Ctx, q: string): Promise<MeetInviteeDto[]> {
  const rows = await ctx.db.all<{ id: string; first_name: string; last_name: string; email: string }>(
    `SELECT id, first_name, last_name, email FROM users
      WHERE disabled_at IS NULL AND email_verified_at IS NOT NULL
        AND (lower(email) LIKE ? ESCAPE '\\' OR lower(first_name || ' ' || last_name) LIKE ? ESCAPE '\\')
      ORDER BY first_name, last_name LIMIT 20`,
    likeOf(q),
    likeOf(q),
  );
  return rows.map((r) => ({ userId: r.id, name: `${r.first_name} ${r.last_name}`.trim(), email: r.email }));
}

/** An e-mail to each named person who can sign in. Queued, never awaited: a mail provider that is slow or down never fails an invitation. Returns how many were queued. */
export async function mailInvites(ctx: Ctx, d: { userIds: string[]; hostName: string; title: string; code: string }): Promise<number> {
  if (d.userIds.length === 0) return 0;
  const marks = d.userIds.map(() => '?').join(',');
  const rows = await ctx.db.all<{ email: string }>(
    `SELECT email FROM users WHERE id IN (${marks}) AND disabled_at IS NULL AND email_verified_at IS NOT NULL`,
    ...d.userIds,
  );
  const link = `${ctx.env.origins[0]}/meet#${d.code}`;
  for (const r of rows)
    void ctx.mailer
      .send(meetInviteMail(r.email, ctx.env.origins[0]!, { hostName: d.hostName, title: d.title, link }))
      .catch(() => undefined);
  return rows.length;
}

/**
 * A notice in the dashboard of EVERY account ("you are invited"), made by the platform itself, valid for as long as the meeting can last. The link is the
 * invitation: everybody who is signed in may join, which is what "invite everyone" means.
 */
export async function noticeEveryone(ctx: Ctx, d: { hostName: string; title: string; code: string; ttlHours: number }): Promise<number> {
  const id = newId('ntf');
  const now = new Date();
  const title = 'You are invited to a meeting';
  const body = `${d.hostName} invited you to a video meeting${d.title ? `: ${d.title}` : ''}. Open it to join.`.slice(0, 600);
  return ctx.db.tx(async () => {
    await ctx.db.run(
      "INSERT INTO notifications (id, title, body, kind, link, status, audience, expires_at, created_by, created_at, sent_at, recipients) VALUES (?,?,?,'info',?,'sent','{}',?,NULL,?,?,0)",
      id,
      title,
      body,
      `/meet#${d.code}`,
      new Date(now.getTime() + d.ttlHours * 3_600_000).toISOString(),
      now.toISOString(),
      now.toISOString(),
    );
    await ctx.db.run(
      'INSERT INTO notification_recipients (notification_id, account_id, created_at) SELECT ?, a.id, ? FROM accounts a',
      id,
      now.toISOString(),
    );
    const n = await ctx.db.one<{ c: number }>('SELECT count(*)::int AS c FROM notification_recipients WHERE notification_id = ?', id);
    await ctx.db.run('UPDATE notifications SET recipients = ? WHERE id = ?', n?.c ?? 0, id);
    return n?.c ?? 0;
  });
}
