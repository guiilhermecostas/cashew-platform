import type { Db } from '../../db/client.js';
import type { Mode, WebhookAttemptDto, WebhookDeliveryDto, WebhookDto, WebhookErrorCode, WebhookEventType } from '@cashew/shared';

export interface HookRow {
  id: string;
  account_id: string;
  url: string;
  events: string;
  secret_enc: string;
  secret_enc_previous: string | null;
  previous_expires_at: string | null;
  enabled: number;
  mode: Mode;
  consecutive_failures: number;
  disabled_reason: 'consecutive_failures' | null;
  retry_max_attempts: number;
  retry_delay_seconds: number | null;
  created_at: string;
}
export const HOOK_COLUMNS =
  'id, account_id, url, events, secret_enc, secret_enc_previous, previous_expires_at, enabled, mode, consecutive_failures, disabled_reason, retry_max_attempts, retry_delay_seconds, created_at';

export interface DeliveryRow {
  id: string;
  event_id: string;
  webhook_id: string;
  attempt: number;
  max_attempts: number;
  status: 'scheduled' | 'delivered' | 'failed';
  next_attempt_at: string | null;
  response_status: number | null;
  duration_ms: number | null;
  error: WebhookErrorCode | null;
  created_at: string;
  last_attempt_at: string | null;
  delivered_at: string | null;
  event_type: WebhookEventType;
}
/** Deliveries always come with their event's type. */
export const DELIVERY_SELECT = `SELECT d.id, d.event_id, d.webhook_id, d.attempt, d.max_attempts, d.status, d.next_attempt_at, d.response_status, d.duration_ms,
       d.error, d.created_at, d.last_attempt_at, d.delivered_at, e.type AS event_type
  FROM webhook_deliveries d JOIN webhook_events e ON e.id = d.event_id`;

export const deliveryDto = (r: DeliveryRow): WebhookDeliveryDto => ({
  id: r.id,
  eventId: r.event_id,
  eventType: r.event_type,
  status: r.status,
  attempt: Number(r.attempt),
  maxAttempts: Number(r.max_attempts),
  nextAttemptAt: r.status === 'scheduled' ? r.next_attempt_at : null,
  responseStatus: r.response_status === null ? null : Number(r.response_status),
  durationMs: r.duration_ms === null ? null : Number(r.duration_ms),
  error: r.error,
  createdAt: r.created_at,
  lastAttemptAt: r.last_attempt_at,
  deliveredAt: r.delivered_at,
});

/** The endpoint as the dashboard sees it. Secrets (current or previous) never appear here, not even masked. */
export async function hookDto(db: Db, r: HookRow, now: Date = new Date()): Promise<WebhookDto> {
  const last = await db.one<DeliveryRow>(
    `${DELIVERY_SELECT} WHERE d.webhook_id = ? AND d.attempt > 0 ORDER BY COALESCE(d.last_attempt_at, d.created_at) DESC, d.id DESC LIMIT 1`,
    r.id,
  );
  const prevActive = r.secret_enc_previous && r.previous_expires_at && Date.parse(r.previous_expires_at) > now.getTime();
  return {
    id: r.id,
    url: r.url,
    mode: r.mode,
    events: JSON.parse(r.events) as WebhookDto['events'],
    enabled: !!r.enabled,
    disabledReason: r.enabled ? null : r.disabled_reason,
    consecutiveFailures: Number(r.consecutive_failures),
    retry: {
      maxAttempts: Number(r.retry_max_attempts),
      delaySeconds: r.retry_delay_seconds === null ? null : Number(r.retry_delay_seconds),
    },
    previousSecretExpiresAt: prevActive ? r.previous_expires_at : null,
    lastDelivery: last
      ? {
          status: last.status,
          eventType: last.event_type,
          responseStatus: last.response_status,
          at: last.last_attempt_at ?? last.created_at,
        }
      : null,
    createdAt: r.created_at,
  };
}

export interface AttemptRow {
  id: string;
  delivery_id: string;
  attempt: number;
  at: string;
  response_status: number | null;
  duration_ms: number | null;
  error: WebhookErrorCode | null;
  response_content_type: string | null;
  response_location: string | null;
  response_body: string | null;
  response_truncated: boolean;
}
export const ATTEMPT_COLUMNS =
  'id, delivery_id, attempt, at, response_status, duration_ms, error, response_content_type, response_location, response_body, response_truncated';

/** An attempt as the merchant sees it. `response` is null when the receiver never answered (the `error` says why). */
export const attemptDto = (r: AttemptRow): WebhookAttemptDto => ({
  id: r.id,
  attempt: Number(r.attempt),
  at: r.at,
  responseStatus: r.response_status === null ? null : Number(r.response_status),
  durationMs: r.duration_ms === null ? null : Number(r.duration_ms),
  error: r.error,
  response:
    r.response_status === null
      ? null
      : { contentType: r.response_content_type, location: r.response_location, body: r.response_body, truncated: !!r.response_truncated },
});
