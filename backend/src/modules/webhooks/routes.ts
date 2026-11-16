import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CreateWebhookRequestSchema,
  ListDeliveriesQuerySchema,
  ListWebhooksQuerySchema,
  PatchWebhookRequestSchema,
  SendTestEventRequestSchema,
  DEFAULT_WEBHOOK_RETRY,
  WEBHOOK_EVENTS,
  WEBHOOK_HEADERS,
  WEBHOOK_LIMITS,
  type CreateWebhookResponseSchema,
  type RotateWebhookSecretResponseSchema,
  type WebhookDeliveryDetailDto,
  type WebhookEventDetailDto,
} from '@cashew/shared';
import { Errors, parse } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { actorOf, requireAuth, requireKycApproved, requireRecentAuth } from '../../plugins/guards.js';
import { decodeCursor, pageOf } from '../payments/cursor.js';
import type { WebhookDispatcher } from './dispatcher.js';
import { disableEndpoint } from './dispatcher.js';
import {
  ATTEMPT_COLUMNS,
  DELIVERY_SELECT,
  HOOK_COLUMNS,
  attemptDto,
  deliveryDto,
  hookDto,
  type AttemptRow,
  type DeliveryRow,
  type HookRow,
} from './dto.js';
import { queueResend, queueTestEvent } from './events.js';
import { newSigningSecret, sealPreviousSecret, sealSecret } from './secrets.js';
import { assertSafeWebhookUrl, policyFor } from './ssrf.js';
import { decryptField } from '../../lib/crypto.js';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NoBody = z.object({}).strict();

/**
 * Webhook endpoints (dashboard API, session-authenticated; NOT the public /v1). Every statement is scoped by the session's account id,
 * so foreign ids simply do not exist (404). Secrets are returned exactly once (creation, rotation) and never listed or logged.
 */
export async function webhookRoutes(app: FastifyInstance, opts: { dispatcher: WebhookDispatcher }) {
  const { ctx } = app;
  const { db, env, audit } = ctx;
  const { dispatcher } = opts;
  const lim = (max: number, timeWindow: string) => ({ rateLimit: { max: env.isTest ? max * 1000 : max, timeWindow } });
  const policy = policyFor(env);
  app.addHook('preHandler', requireAuth);

  const param = (req: { params: unknown }, name: string): string => {
    const v = (req.params as Record<string, unknown>)[name];
    if (typeof v !== 'string' || !ID_RE.test(v)) throw Errors.notFound();
    return v;
  };
  const loadHook = async (accountId: string, id: string): Promise<HookRow> => {
    const row = await db.one<HookRow>(`SELECT ${HOOK_COLUMNS} FROM webhooks WHERE id = ? AND account_id = ?`, id, accountId);
    if (!row) throw Errors.notFound('Webhook not found.');
    return row;
  };

  app.get('/webhooks', async (req) => {
    const q = parse(ListWebhooksQuerySchema, req.query);
    const rows = await db.all<HookRow>(
      `SELECT ${HOOK_COLUMNS} FROM webhooks WHERE account_id = ?${q.mode ? ' AND mode = ?' : ''} ORDER BY created_at DESC, id DESC`,
      req.auth!.account.id,
      ...(q.mode ? [q.mode] : []),
    );
    return { data: await Promise.all(rows.map((r) => hookDto(db, r))) };
  });

  app.post('/webhooks', { config: lim(20, '1 hour') }, async (req, reply): Promise<z.infer<typeof CreateWebhookResponseSchema>> => {
    const body = parse(CreateWebhookRequestSchema, req.body);
    const accountId = req.auth!.account.id;
    if (body.mode === 'live') {
      await requireKycApproved.call(app, req, reply);
      await requireRecentAuth.call(app, req, reply);
    }
    const url = assertSafeWebhookUrl(body.url, policy);
    const events = WEBHOOK_EVENTS.filter((e) => body.events.includes(e)); // de-duplicated, canonical order
    const id = newId('whk');
    const secret = newSigningSecret();
    const now = new Date().toISOString();
    await db.tx(async () => {
      await db.run('SELECT id FROM accounts WHERE id = ? FOR UPDATE', accountId); // serialises the endpoint-count check of one account
      const n = (await db.one<{ n: number }>('SELECT COUNT(*) AS n FROM webhooks WHERE account_id = ? AND mode = ?', accountId, body.mode))!
        .n;
      if (Number(n) >= WEBHOOK_LIMITS.maxEndpointsPerMode)
        throw Errors.conflict(`You can have at most ${WEBHOOK_LIMITS.maxEndpointsPerMode} ${body.mode} webhook endpoints.`);
      await db.run(
        'INSERT INTO webhooks (id, account_id, url, events, secret_enc, enabled, mode, created_at, retry_max_attempts, retry_delay_seconds) VALUES (?,?,?,?,?,1,?,?,?,?)',
        id,
        accountId,
        url,
        JSON.stringify(events),
        sealSecret(env, id, secret),
        body.mode,
        now,
        (body.retry ?? DEFAULT_WEBHOOK_RETRY).maxAttempts,
        (body.retry ?? DEFAULT_WEBHOOK_RETRY).delaySeconds,
      );
    });
    await audit.record('webhook.created', actorOf(req), { webhookId: id, mode: body.mode });
    reply.status(201);
    return { webhook: await hookDto(db, await loadHook(accountId, id)), signingSecret: secret };
  });

  app.patch('/webhooks/:id', async (req) => {
    const id = param(req, 'id');
    const { enabled, retry } = parse(PatchWebhookRequestSchema, req.body);
    const accountId = req.auth!.account.id;
    await loadHook(accountId, id);
    if (retry)
      // The retry policy of THIS endpoint (ADR-0027): bounds are enforced by the schema AND by CHECK constraints in the database.
      await db.run(
        'UPDATE webhooks SET retry_max_attempts = ?, retry_delay_seconds = ? WHERE id = ? AND account_id = ?',
        retry.maxAttempts,
        retry.delaySeconds,
        id,
        accountId,
      );
    if (enabled === true)
      // Re-enabling is a fresh start: the failure counter and the reason are cleared.
      await db.run(
        'UPDATE webhooks SET enabled = 1, disabled_reason = NULL, consecutive_failures = 0 WHERE id = ? AND account_id = ?',
        id,
        accountId,
      );
    else if (enabled === false) await disableEndpoint(ctx, id, null);
    await audit.record('webhook.updated', actorOf(req), {
      webhookId: id,
      ...(enabled !== undefined ? { enabled } : {}),
      ...(retry ? { retry } : {}),
    });
    return hookDto(db, await loadHook(accountId, id));
  });

  app.delete('/webhooks/:id', async (req) => {
    const id = param(req, 'id');
    await loadHook(req.auth!.account.id, id);
    await db.run('DELETE FROM webhooks WHERE id = ? AND account_id = ?', id, req.auth!.account.id); // deliveries go with it (ON DELETE CASCADE)
    await audit.record('webhook.deleted', actorOf(req), { webhookId: id });
    return { ok: true };
  });

  // ── signing secret rotation ────────────────────────────────────────────────────────────────────────────────
  // Step-up (recent password confirmation) is required. The old secret keeps signing for the grace period, next to the new one
  // (one `v1=` each), so the merchant can deploy the new secret without dropping a single event.
  app.post(
    '/webhooks/:id/rotate-secret',
    { config: lim(10, '1 hour'), preHandler: requireRecentAuth },
    async (req): Promise<z.infer<typeof RotateWebhookSecretResponseSchema>> => {
      const id = param(req, 'id');
      parse(NoBody, req.body);
      const accountId = req.auth!.account.id;
      const hook = await loadHook(accountId, id);
      const secret = newSigningSecret();
      const now = Date.now();
      const previousExpiresAt = new Date(now + WEBHOOK_LIMITS.rotationGraceHours * 3_600_000).toISOString();
      const current = decryptField(env.encryptionKey, hook.secret_enc, `webhook:${id}`);
      await db.run(
        'UPDATE webhooks SET secret_enc = ?, secret_enc_previous = ?, previous_expires_at = ? WHERE id = ? AND account_id = ?',
        sealSecret(env, id, secret),
        sealPreviousSecret(env, id, current),
        previousExpiresAt,
        id,
        accountId,
      );
      await audit.record('webhook.secret_rotated', actorOf(req), { webhookId: id, previousValidUntil: previousExpiresAt });
      return {
        webhook: await hookDto(db, await loadHook(accountId, id)),
        signingSecret: secret,
        previousSecretExpiresAt: previousExpiresAt,
      };
    },
  );

  // ── deliveries: the log of an endpoint ─────────────────────────────────────────────────────────────────────
  app.get('/webhooks/:id/deliveries', async (req) => {
    const id = param(req, 'id');
    const q = parse(ListDeliveriesQuerySchema, req.query);
    await loadHook(req.auth!.account.id, id);
    const cur = decodeCursor(q.cursor);
    const rows = await db.all<DeliveryRow>(
      `${DELIVERY_SELECT} WHERE d.webhook_id = ?${q.status ? ' AND d.status = ?' : ''}${q.type ? ' AND e.type = ?' : ''}${cur ? ' AND (d.created_at < ? OR (d.created_at = ? AND d.id < ?))' : ''} ORDER BY d.created_at DESC, d.id DESC LIMIT ?`,
      id,
      ...(q.status ? [q.status] : []),
      ...(q.type ? [q.type] : []),
      ...(cur ? [cur.at, cur.at, cur.id] : []),
      q.limit + 1,
    );
    const { page, nextCursor } = pageOf(rows, q.limit);
    return { data: page.map(deliveryDto), nextCursor };
  });

  /**
   * The eye: one delivery with the request that was made and EVERY attempt with what the receiving server answered. The answer is the merchant's own
   * server's text (cut, cleaned, plain text only: response.ts); the signature is never shown, only its shape.
   */
  app.get('/webhooks/:id/deliveries/:deliveryId', async (req): Promise<WebhookDeliveryDetailDto> => {
    const id = param(req, 'id');
    const deliveryId = param(req, 'deliveryId');
    const accountId = req.auth!.account.id;
    const hook = await loadHook(accountId, id);
    const d = await db.one<DeliveryRow>(`${DELIVERY_SELECT} WHERE d.id = ? AND d.webhook_id = ?`, deliveryId, id);
    if (!d) throw Errors.notFound('Delivery not found.');
    const ev = await db.one<{ payload: string }>(
      'SELECT payload FROM webhook_events WHERE id = ? AND account_id = ?',
      d.event_id,
      accountId,
    );
    if (!ev) throw Errors.notFound('Delivery not found.');
    const attempts = await db.all<AttemptRow>(
      `SELECT ${ATTEMPT_COLUMNS} FROM webhook_attempts WHERE delivery_id = ? ORDER BY attempt ASC`,
      deliveryId,
    );
    return {
      delivery: deliveryDto(d),
      request: {
        method: 'POST',
        url: hook.url,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': WEBHOOK_HEADERS.userAgent,
          [WEBHOOK_HEADERS.eventId]: d.event_id,
          [WEBHOOK_HEADERS.eventType]: d.event_type,
          [WEBHOOK_HEADERS.attempt]: String(Math.max(Number(d.attempt), 1)),
          [WEBHOOK_HEADERS.signature]: 't=<timestamp>,v1=<signature>',
        },
        body: JSON.parse(ev.payload) as WebhookDeliveryDetailDto['request']['body'],
      },
      attempts: attempts.map(attemptDto),
    };
  });

  app.get('/webhooks/:id/events/:eventId', async (req): Promise<WebhookEventDetailDto> => {
    const id = param(req, 'id');
    const eventId = param(req, 'eventId');
    const accountId = req.auth!.account.id;
    await loadHook(accountId, id);
    const ev = await db.one<{
      id: string;
      type: WebhookEventDetailDto['type'];
      mode: WebhookEventDetailDto['mode'];
      payload: string;
      created_at: string;
    }>(
      `SELECT e.id, e.type, e.mode, e.payload, e.created_at FROM webhook_events e
        WHERE e.id = ? AND e.account_id = ? AND EXISTS (SELECT 1 FROM webhook_deliveries d WHERE d.event_id = e.id AND d.webhook_id = ?)`,
      eventId,
      accountId,
      id,
    );
    if (!ev) throw Errors.notFound('Event not found.');
    return {
      id: ev.id,
      type: ev.type,
      mode: ev.mode,
      createdAt: ev.created_at,
      payload: JSON.parse(ev.payload) as WebhookEventDetailDto['payload'],
    };
  });

  /**
   * "Send test event". `webhook.test` (the default) proves the endpoint is reachable and that its signature check works. Any other type is a SAMPLE of
   * that real event, flagged `simulated`, and is sent to test-mode endpoints only: a live endpoint must never receive a "payment" somebody might act on.
   */
  app.post('/webhooks/:id/test', { config: lim(30, '1 hour') }, async (req) => {
    const id = param(req, 'id');
    const { type } = parse(SendTestEventRequestSchema, req.body ?? {});
    const hook = await loadHook(req.auth!.account.id, id);
    if (type !== 'webhook.test' && hook.mode !== 'test')
      throw Errors.conflict('Sample events can only be sent to test-mode endpoints. Use the connection test for a live endpoint.');
    const { deliveryId } = await queueTestEvent(ctx, hook, type);
    await audit.record('webhook.test_sent', actorOf(req), { webhookId: id, type });
    return { delivery: await dispatcher.deliverNow(deliveryId) };
  });

  app.post('/webhooks/:id/deliveries/:deliveryId/resend', { config: lim(60, '1 hour') }, async (req) => {
    const id = param(req, 'id');
    const deliveryId = param(req, 'deliveryId');
    parse(NoBody, req.body);
    const hook = await loadHook(req.auth!.account.id, id);
    const d = await db.one<{ event_id: string; type: string }>(
      'SELECT d.event_id, e.type FROM webhook_deliveries d JOIN webhook_events e ON e.id = d.event_id WHERE d.id = ? AND d.webhook_id = ?',
      deliveryId,
      id,
    );
    if (!d) throw Errors.notFound('Delivery not found.');
    if (!hook.enabled) throw Errors.conflict('This endpoint is disabled. Re-enable it to send events again.');
    const newDelivery = await queueResend(ctx, id, d.event_id);
    await audit.record('webhook.resent', actorOf(req), { webhookId: id, eventId: d.event_id });
    return { delivery: await dispatcher.deliverNow(newDelivery) };
  });
}
