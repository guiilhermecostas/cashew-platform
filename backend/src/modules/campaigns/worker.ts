import type { CampaignType } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { consentWhere, parseAudience } from '../engagement/audience.js';
import { mailFor, marketingSettings, snapshotRecipients } from './service.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** The e-mail campaign queue (modules/campaigns). Tests drive it with `app.campaigns.tick(now)`. */
    campaigns: CampaignWorker;
  }
}

const LEASE_MS = 120_000;

/**
 * The durable queue of e-mail campaigns (ADR-0021). The same pattern as the webhook dispatcher: the database is the queue, claims are atomic
 * (`FOR UPDATE SKIP LOCKED`), so any number of instances can run it and no recipient is claimed twice.
 *
 *  - Rate: at most `per_second` messages per tick (one tick per second) and `per_day` per UTC day across ALL campaigns (the SMTP provider's quota).
 *  - At most once: a recipient row goes queued -> sending -> sent | failed | skipped. A row stuck in `sending` past the lease means the process
 *    died after claiming it; it is closed as failed ('interrupted') and NEVER sent again, because nobody can tell whether the message left.
 *    Rows still `queued` simply continue after a restart.
 *  - Consent is checked AT SEND TIME: somebody who opted out after the campaign was scheduled is skipped.
 *  - "sent" means handed to the mail transport (which retries transient faults itself); opens and clicks are NOT tracked.
 */
export class CampaignWorker {
  private running = false;
  constructor(private readonly ctx: Ctx) {}

  /** One pass. Returns the number of messages handed to the mailer. Overlapping calls on one instance are ignored (the next tick picks up). */
  async tick(now: Date = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.pass(now);
    } finally {
      this.running = false;
    }
  }

  private async pass(now: Date): Promise<number> {
    const { db } = this.ctx;
    const nowIso = now.toISOString();
    await this.promoteDue(nowIso);
    await db.run(
      "UPDATE campaign_recipients SET status = 'failed', error = 'interrupted' WHERE status = 'sending' AND claimed_at < ?",
      new Date(now.getTime() - LEASE_MS).toISOString(),
    );
    const settings = await marketingSettings(this.ctx, now);
    let budget = Math.min(settings.perSecond, Math.max(0, settings.perDay - settings.sentToday));
    let handed = 0;
    const active = await db.all<{ id: string }>("SELECT id FROM campaigns WHERE status = 'sending' ORDER BY started_at ASC, id ASC");
    for (const { id } of active) {
      if (budget > 0) {
        const n = await this.sendBatch(id, budget, settings.footerAddress, nowIso);
        budget -= n;
        handed += n;
      }
      await this.finishIfDone(id, nowIso);
    }
    return handed;
  }

  /** Scheduled campaigns whose time has come start now: their recipients are resolved at this moment. */
  private async promoteDue(nowIso: string): Promise<void> {
    const { db, audit } = this.ctx;
    for (const { id } of await db.all<{ id: string }>(
      "SELECT id FROM campaigns WHERE status = 'scheduled' AND scheduled_at <= ?",
      nowIso,
    )) {
      await db.tx(async () => {
        const row = await db.one<{ audience: string; type: CampaignType }>(
          "UPDATE campaigns SET status = 'sending', started_at = ?, updated_at = ? WHERE id = ? AND status = 'scheduled' RETURNING audience, type",
          nowIso,
          nowIso,
          id,
        );
        if (!row) return; // another instance promoted it
        const queued = await snapshotRecipients(this.ctx, id, parseAudience(row.audience), row.type);
        await audit.record('admin.campaign.started', {}, { campaignId: id, recipients: queued, scheduled: true });
      });
    }
  }

  private async sendBatch(campaignId: string, limit: number, footer: string, nowIso: string): Promise<number> {
    const { db, mailer, log } = this.ctx;
    const claimed = await db.all<{ user_id: string }>(
      `UPDATE campaign_recipients SET status = 'sending', claimed_at = ?
        WHERE campaign_id = ? AND user_id IN (
          SELECT user_id FROM campaign_recipients WHERE campaign_id = ? AND status = 'queued' ORDER BY user_id LIMIT ? FOR UPDATE SKIP LOCKED)
        RETURNING user_id`,
      nowIso,
      campaignId,
      campaignId,
      limit,
    );
    if (!claimed.length) return 0;
    const c = (await db.one<{ subject: string; preheader: string; body: string; type: CampaignType; status: string }>(
      'SELECT subject, preheader, body, type, status FROM campaigns WHERE id = ?',
      campaignId,
    ))!;
    const settle = (userId: string, status: 'sent' | 'failed' | 'skipped', error: string | null) =>
      db.run(
        "UPDATE campaign_recipients SET status = ?, error = ?, sent_at = ? WHERE campaign_id = ? AND user_id = ? AND status = 'sending'",
        status,
        error,
        status === 'sent' ? new Date().toISOString() : null,
        campaignId,
        userId,
      );
    if (c.status !== 'sending') {
      // Paused or canceled between the claim and now: give the rows back untouched.
      await db.run(
        "UPDATE campaign_recipients SET status = 'queued', claimed_at = NULL WHERE campaign_id = ? AND status = 'sending'",
        campaignId,
      );
      return 0;
    }
    let handed = 0;
    for (const { user_id } of claimed) {
      const u = await db.one<{ id: string; email: string; first_name: string }>(
        `SELECT u.id, u.email, u.first_name FROM users u WHERE u.id = ? AND ${consentWhere(c.type)}`,
        user_id,
      );
      if (!u) {
        await settle(user_id, 'skipped', 'not_eligible'); // opted out, or the address is no longer verified, since the campaign was queued
        continue;
      }
      try {
        await mailer.send(mailFor(this.ctx, c, u, footer));
        await settle(user_id, 'sent', null);
        handed++;
      } catch (e) {
        log.warn({ campaignId, err: e instanceof Error ? e.name : 'unknown' }, 'campaign message not accepted'); // never the address
        await settle(user_id, 'failed', 'mail_rejected');
      }
    }
    return handed;
  }

  /** No queued or in-flight row left: the campaign is over. */
  private async finishIfDone(campaignId: string, nowIso: string): Promise<void> {
    const { db, audit } = this.ctx;
    const open = await db.one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM campaign_recipients WHERE campaign_id = ? AND status IN ('queued','sending')",
      campaignId,
    );
    if (Number(open?.n ?? 0) > 0) return;
    await db.tx(async () => {
      const counts = await db.one<{ sent: number; failed: number; skipped: number }>(
        `SELECT COUNT(*) FILTER (WHERE status = 'sent') AS sent, COUNT(*) FILTER (WHERE status = 'failed') AS failed, COUNT(*) FILTER (WHERE status = 'skipped') AS skipped
           FROM campaign_recipients WHERE campaign_id = ?`,
        campaignId,
      );
      const sent = Number(counts?.sent ?? 0);
      const failed = Number(counts?.failed ?? 0);
      const r = await db.run(
        "UPDATE campaigns SET status = ?, completed_at = ?, updated_at = ? WHERE id = ? AND status = 'sending'",
        sent === 0 && failed > 0 ? 'failed' : 'sent',
        nowIso,
        nowIso,
        campaignId,
      );
      if (r.changes === 1)
        await audit.record('admin.campaign.completed', {}, { campaignId, sent, failed, skipped: Number(counts?.skipped ?? 0) });
    });
  }
}
