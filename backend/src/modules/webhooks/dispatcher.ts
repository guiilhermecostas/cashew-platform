import { WEBHOOK_HEADERS, WEBHOOK_LIMITS, retryDelaySeconds, type WebhookDeliveryDto, type WebhookErrorCode } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import type { Db } from '../../db/client.js';
import { newId } from '../../lib/ids.js';
import type { StoredResponse } from './response.js';
import { HOOK_COLUMNS, DELIVERY_SELECT, deliveryDto, type DeliveryRow, type HookRow } from './dto.js';
import { activeSecrets } from './secrets.js';
import { buildSignatureHeader } from './signing.js';

/** True for an event sent from "Send test event": its envelope carries `\"simulated\": true` (events.ts). */
export const payloadIsSimulated = (payload: string): boolean => {
  try {
    return (JSON.parse(payload) as { simulated?: unknown }).simulated === true;
  } catch {
    return false;
  }
};
const eventIsSimulated = async (db: Db, eventId: string): Promise<boolean> => {
  const e = await db.one<{ payload: string }>('SELECT payload FROM webhook_events WHERE id = ?', eventId);
  return !!e && payloadIsSimulated(e.payload);
};

export interface DispatcherOptions {
  /** [0,1). Tests inject a constant to make the jitter deterministic. */
  random?: () => number;
  /** Concurrent requests per endpoint, so one slow endpoint cannot hog the dispatcher. */
  perEndpointConcurrency?: number;
  /** Attempts launched per tick, in total. */
  maxBatch?: number;
  /** How long a claimed attempt is reserved for. If the process dies mid-request the delivery becomes due again after this. */
  leaseMs?: number;
}

interface Claimed {
  id: string;
  webhook_id: string;
}

/**
 * Sends scheduled deliveries and records what happened.
 *
 * Claiming is ATOMIC: `UPDATE … WHERE status = 'scheduled' AND next_attempt_at <= now` bumps the attempt counter and pushes
 * `next_attempt_at` to the end of a short lease in one statement, so two ticks, two workers or two processes never send the same attempt.
 * Outcomes: 2xx → delivered; anything else (3xx included, redirects are never followed), timeout, DNS or TLS error → failure → retry
 * with exponential backoff and jitter until `maxAttempts`, then failed. Delivery is at-least-once: a crash after the receiver
 * answered but before we recorded it re-sends the attempt after the lease expires (receivers dedupe on the event id).
 */
export class WebhookDispatcher {
  private readonly inflight = new Map<string, number>();
  private readonly random: () => number;
  private readonly perEndpoint: number;
  private readonly maxBatch: number;
  private readonly leaseMs: number;

  constructor(
    private readonly ctx: Ctx,
    opts: DispatcherOptions = {},
  ) {
    this.random = opts.random ?? Math.random;
    this.perEndpoint = opts.perEndpointConcurrency ?? 2;
    this.maxBatch = opts.maxBatch ?? 50;
    this.leaseMs = opts.leaseMs ?? 60_000;
  }

  /**
   * Delay before the attempt that follows attempt `attempt` (1-based). The endpoint's own choice (`fixedSeconds`, never below 30) is exactly that long:
   * it is what the merchant asked for and what the dashboard promises. The progressive schedule gets ±10% jitter so that endpoints that failed together
   * do not all come back at the same instant.
   */
  retryDelayMs(attempt: number, fixedSeconds: number | null = null): number {
    if (fixedSeconds !== null) return fixedSeconds * 1000;
    return Math.round(retryDelaySeconds({ delaySeconds: null }, attempt) * 1000 * (0.9 + this.random() * 0.2));
  }

  /**
   * Launches due deliveries within the caps and resolves when those attempts are recorded. Safe to call concurrently.
   * Fairness: due work is looked at PER ENDPOINT (oldest first) and each endpoint gets at most `perEndpointConcurrency` requests in flight,
   * so an endpoint with a huge backlog (or one that hangs until the timeout) can never starve the others.
   */
  async tick(now: Date = new Date()): Promise<number> {
    const nowIso = now.toISOString();
    const endpoints = await this.ctx.db.all<{ webhook_id: string }>(
      `SELECT webhook_id FROM webhook_deliveries WHERE status = 'scheduled' AND next_attempt_at <= ?
        GROUP BY webhook_id ORDER BY MIN(next_attempt_at) ASC LIMIT ?`,
      nowIso,
      this.maxBatch,
    );
    const launched: Promise<void>[] = [];
    for (const { webhook_id } of endpoints) {
      const free = this.perEndpoint - (this.inflight.get(webhook_id) ?? 0);
      const room = Math.min(free, this.maxBatch - launched.length);
      if (room <= 0) continue;
      const rows = await this.ctx.db.all<{ id: string }>(
        "SELECT id FROM webhook_deliveries WHERE webhook_id = ? AND status = 'scheduled' AND next_attempt_at <= ? ORDER BY next_attempt_at ASC, id ASC LIMIT ?",
        webhook_id,
        nowIso,
        room,
      );
      for (const r of rows) {
        if (!(await this.claim(r.id, now))) continue; // another tick or worker got it first
        launched.push(this.run(r.id, webhook_id, now));
      }
    }
    await Promise.all(launched);
    return launched.length;
  }

  /** Test event / resend: attempts one delivery right now (if it is due and nobody else claimed it) and returns its resulting state. */
  async deliverNow(deliveryId: string, now: Date = new Date()): Promise<WebhookDeliveryDto | null> {
    const d = await this.ctx.db.one<Claimed>('SELECT id, webhook_id FROM webhook_deliveries WHERE id = ?', deliveryId);
    if (d && (await this.claim(d.id, now))) await this.run(d.id, d.webhook_id, now);
    return this.load(deliveryId);
  }

  async load(deliveryId: string): Promise<WebhookDeliveryDto | null> {
    const r = await this.ctx.db.one<DeliveryRow>(`${DELIVERY_SELECT} WHERE d.id = ?`, deliveryId);
    return r ? deliveryDto(r) : null;
  }

  private async claim(id: string, now: Date): Promise<boolean> {
    const r = await this.ctx.db.one<{ id: string }>(
      `UPDATE webhook_deliveries SET attempt = attempt + 1, next_attempt_at = ?, last_attempt_at = ?
        WHERE id = ? AND status = 'scheduled' AND next_attempt_at <= ? RETURNING id`,
      new Date(now.getTime() + this.leaseMs).toISOString(),
      now.toISOString(),
      id,
      now.toISOString(),
    );
    return !!r;
  }

  private async run(deliveryId: string, webhookId: string, now: Date): Promise<void> {
    this.inflight.set(webhookId, (this.inflight.get(webhookId) ?? 0) + 1);
    try {
      await this.attempt(deliveryId, now);
    } catch (e) {
      // Never leak details (they could contain the URL or a secret); the delivery records a fixed code and is retried like any failure.
      this.ctx.log.error({ deliveryId, err: e instanceof Error ? e.name : 'unknown' }, 'webhook attempt crashed');
      await this.record(deliveryId, now, { status: null, error: 'internal_error', durationMs: 0 });
    } finally {
      const n = (this.inflight.get(webhookId) ?? 1) - 1;
      if (n <= 0) this.inflight.delete(webhookId);
      else this.inflight.set(webhookId, n);
    }
  }

  private async attempt(deliveryId: string, now: Date): Promise<void> {
    const { db, env } = this.ctx;
    const d = (await db.one<DeliveryRow>(`${DELIVERY_SELECT} WHERE d.id = ?`, deliveryId))!;
    const hook = await db.one<HookRow>(`SELECT ${HOOK_COLUMNS} FROM webhooks WHERE id = ?`, d.webhook_id);
    const ev = await db.one<{ payload: string }>('SELECT payload FROM webhook_events WHERE id = ?', d.event_id);
    if (!hook || !ev) return this.record(deliveryId, now, { status: null, error: 'internal_error', durationMs: 0 }, true);
    // Test events (the connection test and the samples) work on a disabled endpoint: that is how you check a fix before re-enabling. Everything else stops at once.
    if (!hook.enabled && d.event_type !== 'webhook.test' && !payloadIsSimulated(ev.payload))
      return this.record(deliveryId, now, { status: null, error: 'endpoint_disabled', durationMs: 0 }, true);
    if (Buffer.byteLength(ev.payload) > WEBHOOK_LIMITS.maxPayloadBytes)
      return this.record(deliveryId, now, { status: null, error: 'payload_too_large', durationMs: 0 }, true);

    const timestamp = Math.floor(now.getTime() / 1000);
    const signature = buildSignatureHeader(activeSecrets(env, hook, now), timestamp, ev.payload);
    const result = await this.ctx.webhookSender.send({
      url: hook.url,
      scope: hook.account_id,
      body: ev.payload,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': WEBHOOK_HEADERS.userAgent,
        [WEBHOOK_HEADERS.eventId]: d.event_id,
        [WEBHOOK_HEADERS.eventType]: d.event_type,
        [WEBHOOK_HEADERS.attempt]: String(d.attempt),
        [WEBHOOK_HEADERS.signature]: signature,
      },
    });
    await this.record(deliveryId, now, result);
  }

  /** Stores the outcome of the attempt that was just made (and only if the delivery is still scheduled). `final` forces the terminal state. */
  private async record(
    deliveryId: string,
    now: Date,
    r: { status: number | null; error?: WebhookErrorCode; durationMs: number; response?: StoredResponse },
    final = false,
  ): Promise<void> {
    const { db, audit } = this.ctx;
    const nowIso = now.toISOString();
    await db.tx(async () => {
      // FOR UPDATE: a second recorder of the same delivery waits and then finds it no longer scheduled.
      const d = await db.one<DeliveryRow>(`${DELIVERY_SELECT} WHERE d.id = ? FOR UPDATE OF d`, deliveryId);
      if (!d || d.status !== 'scheduled') return;
      const error: WebhookErrorCode | null =
        r.error ??
        (r.status !== null && r.status >= 200 && r.status < 300
          ? null
          : r.status !== null && r.status >= 300 && r.status < 400
            ? 'redirect_not_followed'
            : 'http_error');
      // A test event (the connection test or a sample) says nothing about the health of the endpoint: it never counts towards disabling it.
      const isTest = d.event_type === 'webhook.test' || (await eventIsSimulated(db, d.event_id));
      // The log: one row per attempt, with what the receiver answered. Appended in the same transaction as the outcome, so the two never disagree.
      await db.run(
        `INSERT INTO webhook_attempts (id, delivery_id, attempt, at, response_status, duration_ms, error, response_content_type, response_location, response_body, response_truncated)
         VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (delivery_id, attempt) DO NOTHING`,
        newId('att'),
        deliveryId,
        d.attempt,
        nowIso,
        r.status,
        r.durationMs,
        error,
        r.response?.contentType ?? null,
        r.response?.location ?? null,
        r.response?.body ?? null,
        r.response?.truncated ?? false,
      );
      if (!error) {
        await db.run(
          "UPDATE webhook_deliveries SET status = 'delivered', next_attempt_at = NULL, response_status = ?, duration_ms = ?, error = NULL, delivered_at = ? WHERE id = ?",
          r.status,
          r.durationMs,
          nowIso,
          deliveryId,
        );
        if (!isTest) await db.run('UPDATE webhooks SET consecutive_failures = 0 WHERE id = ?', d.webhook_id);
        return;
      }
      // The endpoint's CURRENT policy applies to what is still waiting: lowering the attempts ends a delivery sooner, a new wait is used from the next retry.
      // (The attempts recorded when the delivery was created are a ceiling: raising the number reaches deliveries created from then on.)
      const policy = await db.one<Pick<HookRow, 'retry_max_attempts' | 'retry_delay_seconds'>>(
        'SELECT retry_max_attempts, retry_delay_seconds FROM webhooks WHERE id = ?',
        d.webhook_id,
      );
      const allowed = Math.min(Number(d.max_attempts), policy ? Number(policy.retry_max_attempts) : Number(d.max_attempts));
      const last = final || d.attempt >= allowed;
      await db.run(
        'UPDATE webhook_deliveries SET status = ?, next_attempt_at = ?, response_status = ?, duration_ms = ?, error = ? WHERE id = ?',
        last ? 'failed' : 'scheduled',
        last
          ? null
          : new Date(
              now.getTime() + this.retryDelayMs(d.attempt, policy?.retry_delay_seconds == null ? null : Number(policy.retry_delay_seconds)),
            ).toISOString(),
        r.status,
        r.durationMs,
        error,
        deliveryId,
      );
      if (!last || isTest || error === 'endpoint_disabled') return;
      // A delivery failed for good: count it; enough in a row disables the endpoint (a later success resets the counter).
      await db.run('UPDATE webhooks SET consecutive_failures = consecutive_failures + 1 WHERE id = ?', d.webhook_id);
      const hook = (await db.one<Pick<HookRow, 'account_id' | 'consecutive_failures' | 'enabled'>>(
        'SELECT account_id, consecutive_failures, enabled FROM webhooks WHERE id = ?',
        d.webhook_id,
      ))!;
      if (hook.enabled && hook.consecutive_failures >= WEBHOOK_LIMITS.autoDisableAfter) {
        await disableEndpoint(this.ctx, d.webhook_id, 'consecutive_failures');
        await audit.record(
          'webhook.auto_disabled',
          { accountId: hook.account_id },
          { webhookId: d.webhook_id, consecutiveFailures: Number(hook.consecutive_failures) },
        );
      }
    });
  }

  /** Retention: events (and, by cascade, their deliveries) older than the retention window are deleted. */
  async purge(now: Date = new Date()): Promise<number> {
    return (
      await this.ctx.db.run(
        'DELETE FROM webhook_events WHERE created_at < ?',
        new Date(now.getTime() - WEBHOOK_LIMITS.retentionDays * 86_400_000).toISOString(),
      )
    ).changes;
  }
}

/** Switches an endpoint off and gives up on its queued deliveries (they would only fail against a disabled endpoint). */
export async function disableEndpoint(ctx: Ctx, webhookId: string, reason: 'consecutive_failures' | null): Promise<void> {
  await ctx.db.tx(async () => {
    await ctx.db.run('UPDATE webhooks SET enabled = 0, disabled_reason = ? WHERE id = ?', reason, webhookId);
    await ctx.db.run(
      "UPDATE webhook_deliveries SET status = 'failed', next_attempt_at = NULL, error = 'endpoint_disabled' WHERE webhook_id = ? AND status = 'scheduled'",
      webhookId,
    );
  });
}
