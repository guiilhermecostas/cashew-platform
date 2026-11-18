import {
  CAMPAIGN_CONFIRM_WORD,
  parseCampaignMarkup,
  type Audience,
  type CampaignCompose,
  type CampaignDto,
  type CampaignSend,
  type CampaignStatus,
  type CampaignType,
  type MarketingSettingsDto,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { claimStaffStep, requireStaffCode, wrongStaffCode } from '../admin/second-factor.js';
import type { StaffRow } from '../admin/session.js';
import { accountFilter, consentWhere, countUsers, parseAudience } from '../engagement/audience.js';
import { decodeCursor, pageOf } from '../payments/cursor.js';
import { campaignMail } from './render.js';
import { unsubscribeToken } from './tokens.js';

interface Row {
  id: string;
  name: string;
  subject: string;
  preheader: string;
  body: string;
  type: CampaignType;
  status: CampaignStatus;
  audience: string;
  scheduled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_by: string | null;
  created_at: string;
  author: string | null;
  total: number;
  queued: number;
  sent: number;
  failed: number;
  skipped: number;
}

const SELECT = `SELECT c.id, c.name, c.subject, c.preheader, c.body, c.type, c.status, c.audience, c.scheduled_at, c.started_at, c.completed_at,
       c.created_by, c.created_at, (SELECT name FROM staff_users s WHERE s.id = c.created_by) AS author,
       (SELECT COUNT(*) FROM campaign_recipients r WHERE r.campaign_id = c.id) AS total,
       (SELECT COUNT(*) FROM campaign_recipients r WHERE r.campaign_id = c.id AND r.status IN ('queued','sending')) AS queued,
       (SELECT COUNT(*) FROM campaign_recipients r WHERE r.campaign_id = c.id AND r.status = 'sent') AS sent,
       (SELECT COUNT(*) FROM campaign_recipients r WHERE r.campaign_id = c.id AND r.status = 'failed') AS failed,
       (SELECT COUNT(*) FROM campaign_recipients r WHERE r.campaign_id = c.id AND r.status = 'skipped') AS skipped
  FROM campaigns c`;

const toDto = (r: Row): CampaignDto => ({
  id: r.id,
  name: r.name,
  subject: r.subject,
  preheader: r.preheader,
  body: r.body,
  type: r.type,
  status: r.status,
  audience: parseAudience(r.audience),
  scheduledAt: r.scheduled_at,
  startedAt: r.started_at,
  completedAt: r.completed_at,
  createdAt: r.created_at,
  createdBy: r.created_by ? (r.author ?? 'Staff') : null,
  counts: { total: Number(r.total), queued: Number(r.queued), sent: Number(r.sent), failed: Number(r.failed), skipped: Number(r.skipped) },
});

export async function loadCampaign(ctx: Ctx, id: string): Promise<CampaignDto> {
  const r = await ctx.db.one<Row>(`${SELECT} WHERE c.id = ?`, id);
  if (!r) throw Errors.notFound('Campaign not found.');
  return toDto(r);
}

export async function listCampaigns(ctx: Ctx, q: { limit: number; cursor?: string }) {
  const cur = decodeCursor(q.cursor);
  const rows = await ctx.db.all<Row>(
    `${SELECT}${cur ? ' WHERE (c.created_at < ? OR (c.created_at = ? AND c.id < ?))' : ''} ORDER BY c.created_at DESC, c.id DESC LIMIT ?`,
    ...(cur ? [cur.at, cur.at, cur.id] : []),
    q.limit + 1,
  );
  const { page, nextCursor } = pageOf(rows, q.limit);
  return { data: page.map(toDto), nextCursor };
}

export async function createCampaign(ctx: Ctx, staffId: string, body: CampaignCompose): Promise<CampaignDto> {
  const id = newId('cmp');
  const now = new Date().toISOString();
  await ctx.db.run(
    "INSERT INTO campaigns (id, name, subject, preheader, body, type, status, audience, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,'draft',?,?,?,?)",
    id,
    body.name,
    body.subject,
    body.preheader,
    body.body,
    body.type,
    JSON.stringify(body.audience),
    staffId,
    now,
    now,
  );
  await ctx.audit.record('admin.campaign.created', {}, { staffId, campaignId: id, type: body.type });
  return loadCampaign(ctx, id);
}

export async function updateCampaign(ctx: Ctx, staffId: string, id: string, body: CampaignCompose): Promise<CampaignDto> {
  const r = await ctx.db.run(
    "UPDATE campaigns SET name = ?, subject = ?, preheader = ?, body = ?, type = ?, audience = ?, updated_at = ? WHERE id = ? AND status = 'draft'",
    body.name,
    body.subject,
    body.preheader,
    body.body,
    body.type,
    JSON.stringify(body.audience),
    new Date().toISOString(),
    id,
  );
  if (r.changes !== 1) {
    await loadCampaign(ctx, id);
    throw Errors.conflict('Only a draft can be edited.');
  }
  await ctx.audit.record('admin.campaign.updated', {}, { staffId, campaignId: id });
  return loadCampaign(ctx, id);
}

export async function deleteCampaign(ctx: Ctx, staffId: string, id: string): Promise<void> {
  const r = await ctx.db.run("DELETE FROM campaigns WHERE id = ? AND status = 'draft'", id);
  if (r.changes !== 1) {
    await loadCampaign(ctx, id);
    throw Errors.conflict('Only a draft can be deleted.');
  }
  await ctx.audit.record('admin.campaign.deleted', {}, { staffId, campaignId: id });
}

/** What the person who writes it needs before sending: markup problems and how many people would get it right now. */
export async function previewCampaign(ctx: Ctx, id: string) {
  const c = await loadCampaign(ctx, id);
  return { subject: c.subject, errors: parseCampaignMarkup(c.body).errors, recipients: await countUsers(ctx.db, c.audience, c.type) };
}

export const audienceUsers = (ctx: Ctx, a: Audience, type: CampaignType) => countUsers(ctx.db, a, type);

// ── settings ────────────────────────────────────────────────────────────────
const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();

export async function marketingSettings(ctx: Ctx, now = new Date()): Promise<MarketingSettingsDto> {
  const s = (await ctx.db.one<{ per_second: number; per_day: number; footer_address: string; updated_at: string }>(
    "SELECT per_second, per_day, footer_address, updated_at FROM marketing_settings WHERE id = 'default'",
  ))!;
  const sent = await ctx.db.one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM campaign_recipients WHERE status = 'sent' AND sent_at >= ?",
    startOfUtcDay(now),
  );
  return {
    perSecond: Number(s.per_second),
    perDay: Number(s.per_day),
    footerAddress: s.footer_address,
    sentToday: Number(sent?.n ?? 0),
    updatedAt: s.updated_at,
  };
}

export async function updateMarketingSettings(
  ctx: Ctx,
  staffId: string,
  body: { perSecond: number; perDay: number; footerAddress: string },
): Promise<MarketingSettingsDto> {
  await ctx.db.run(
    "UPDATE marketing_settings SET per_second = ?, per_day = ?, footer_address = ?, updated_at = ?, updated_by = ? WHERE id = 'default'",
    body.perSecond,
    body.perDay,
    body.footerAddress,
    new Date().toISOString(),
    staffId,
  );
  await ctx.audit.record('admin.campaign.settings_updated', {}, { staffId, perSecond: body.perSecond, perDay: body.perDay });
  return marketingSettings(ctx);
}

// ── test e-mail ─────────────────────────────────────────────────────────────
/** A test goes to the staff member's OWN address only: there is no way to name another recipient. */
export async function sendTest(ctx: Ctx, staff: StaffRow, id: string): Promise<void> {
  const c = await loadCampaign(ctx, id);
  const problems = parseCampaignMarkup(c.body).errors;
  // i18n-server-ignore: the problems come from shared/src/campaign-markup.ts, whose messages are in the pt-BR catalogue
  if (problems.length) throw Errors.validation(problems[0]!, { body: problems[0]! });
  const settings = await marketingSettings(ctx);
  const mail = campaignMail(
    ctx.env.origins[0]!,
    { ...c },
    {
      to: staff.email,
      firstName: staff.name.split(' ')[0] ?? null,
      unsubscribeUrl: c.type === 'marketing' ? `${ctx.env.origins[0]}/unsubscribe?token=test` : null,
    },
    settings.footerAddress,
  );
  // The test message never carries a working unsubscribe token (the staff member is not a recipient) and is clearly marked.
  await ctx.mailer.send({ ...mail, subject: `[Test] ${c.subject}` });
  await ctx.audit.record('admin.campaign.test_sent', {}, { staffId: staff.id, campaignId: id });
}

// ── start / schedule ────────────────────────────────────────────────────────
/** Puts every eligible user of the audience in the queue (at most once each). Used when a campaign starts, now or when its schedule arrives. */
export async function snapshotRecipients(ctx: Ctx, campaignId: string, audience: Audience, type: CampaignType): Promise<number> {
  const { where, params } = accountFilter(audience);
  const r = await ctx.db.run(
    `INSERT INTO campaign_recipients (campaign_id, user_id, status)
       SELECT ?, u.id, 'queued' FROM users u JOIN accounts a ON a.id = u.account_id WHERE ${where} AND ${consentWhere(type)}
     ON CONFLICT DO NOTHING`,
    campaignId,
    ...(params as never[]),
  );
  return r.changes;
}

export async function startCampaign(
  ctx: Ctx,
  staff: StaffRow,
  id: string,
  body: CampaignSend,
  actor: { ip: string | null; userAgent: string | null },
): Promise<CampaignDto> {
  const c = await loadCampaign(ctx, id);
  const problems = parseCampaignMarkup(c.body).errors;
  // i18n-server-ignore: the problems come from shared/src/campaign-markup.ts, whose messages are in the pt-BR catalogue
  if (problems.length) throw Errors.validation(problems[0]!, { body: problems[0]! });
  if (body.confirmWord !== CAMPAIGN_CONFIRM_WORD[c.type])
    throw Errors.validation(`Type ${CAMPAIGN_CONFIRM_WORD[c.type]} to confirm.`, { confirmWord: `Type ${CAMPAIGN_CONFIRM_WORD[c.type]}` });
  let scheduledAt: string | null = null;
  if (body.scheduledAt) {
    const t = Date.parse(body.scheduledAt);
    if (!(t >= Date.now() + 60_000 && t <= Date.now() + 30 * 86_400_000))
      throw Errors.validation('Schedule it at least a minute from now and within 30 days.', {
        scheduledAt: 'Choose a time between 1 minute and 30 days from now',
      });
    scheduledAt = new Date(t).toISOString();
  }
  // The authenticator code is checked first (counted, locked-out on failure) and spent in the same transaction as the state change.
  const step = await requireStaffCode(ctx, staff, body.totpCode, () =>
    ctx.audit.record('admin.campaign.totp_failed', actor, { staffId: staff.id, campaignId: id }),
  );
  await ctx.db.tx(async () => {
    const row = await ctx.db.one<{ status: string; audience: string; type: CampaignType }>(
      'SELECT status, audience, type FROM campaigns WHERE id = ? FOR UPDATE',
      id,
    );
    if (!row) throw Errors.notFound('Campaign not found.');
    if (row.status !== 'draft') throw Errors.conflict('This campaign was already started.');
    const audience = parseAudience(row.audience);
    const now = await countUsers(ctx.db, audience, row.type);
    if (now !== body.confirmCount)
      throw Errors.conflict(`The audience changed: ${now} recipient${now === 1 ? '' : 's'} now. Review and confirm again.`);
    if (now === 0) throw Errors.validation('Nobody would receive this campaign.');
    if (!(await claimStaffStep(ctx, staff.id, step))) throw wrongStaffCode();
    const at = new Date().toISOString();
    if (scheduledAt) {
      await ctx.db.run("UPDATE campaigns SET status = 'scheduled', scheduled_at = ?, updated_at = ? WHERE id = ?", scheduledAt, at, id);
      await ctx.audit.record('admin.campaign.scheduled', actor, { staffId: staff.id, campaignId: id, recipients: now, at: scheduledAt });
    } else {
      await ctx.db.run("UPDATE campaigns SET status = 'sending', started_at = ?, updated_at = ? WHERE id = ?", at, at, id);
      const queued = await snapshotRecipients(ctx, id, audience, row.type);
      await ctx.audit.record('admin.campaign.started', actor, { staffId: staff.id, campaignId: id, recipients: queued });
    }
  });
  return loadCampaign(ctx, id);
}

// ── pause / resume / cancel ─────────────────────────────────────────────────
async function transition(
  ctx: Ctx,
  staffId: string,
  id: string,
  from: CampaignStatus[],
  to: CampaignStatus,
  event: string,
): Promise<CampaignDto> {
  await ctx.db.tx(async () => {
    const r = await ctx.db.run(
      `UPDATE campaigns SET status = ?, updated_at = ? WHERE id = ? AND status = ANY(?::text[])`,
      to,
      new Date().toISOString(),
      id,
      from as never, // a text[] parameter
    );
    if (r.changes !== 1) {
      await loadCampaign(ctx, id);
      throw new AppError(
        'conflict',
        `A campaign that is ${(await loadCampaign(ctx, id)).status} cannot be ${to === 'canceled' ? 'canceled' : to === 'paused' ? 'paused' : 'resumed'}.`,
        409,
      );
    }
    if (to === 'canceled')
      await ctx.db.run(
        "UPDATE campaign_recipients SET status = 'skipped', error = 'canceled' WHERE campaign_id = ? AND status IN ('queued','sending')",
        id,
      );
    await ctx.audit.record(event, {}, { staffId, campaignId: id });
  });
  return loadCampaign(ctx, id);
}
export const pauseCampaign = (ctx: Ctx, staffId: string, id: string) =>
  transition(ctx, staffId, id, ['sending'], 'paused', 'admin.campaign.paused');
export const resumeCampaign = (ctx: Ctx, staffId: string, id: string) =>
  transition(ctx, staffId, id, ['paused'], 'sending', 'admin.campaign.resumed');
export const cancelCampaign = (ctx: Ctx, staffId: string, id: string) =>
  transition(ctx, staffId, id, ['scheduled', 'sending', 'paused'], 'canceled', 'admin.campaign.canceled');

/** Per-recipient mail, with that user's own signed unsubscribe link. */
export const mailFor = (
  ctx: Ctx,
  c: { subject: string; preheader: string; body: string; type: CampaignType },
  u: { id: string; email: string; first_name: string },
  footer: string,
) => {
  const origin = ctx.env.origins[0]!;
  return campaignMail(
    origin,
    c,
    {
      to: u.email,
      firstName: u.first_name,
      unsubscribeUrl: c.type === 'marketing' ? `${origin}/unsubscribe?token=${unsubscribeToken(ctx.env, u.id)}` : null,
    },
    footer,
  );
};
