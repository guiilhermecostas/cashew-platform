import {
  WEBHOOK_API_VERSION,
  WEBHOOK_LIMITS,
  type Currency,
  type Mode,
  type PayoutDto,
  type WebhookEventName,
  type WebhookEventPayload,
  type WebhookEventType,
  type WebhookPaymentObject,
  type WebhookPayoutObject,
  type WebhookRefundObject,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { newId } from '../../lib/ids.js';
import type { HookRow } from './dto.js';
import { MBWAY_LATERAL, mbwayDtoOf, methodsOf, type MbwayCols } from '../checkout/mbway-dto.js';

/**
 * The outbox. `emit*` functions are called by the code that changes payment / payout state, INSIDE the same database transaction, so an
 * event exists if and only if the change was committed. They only write rows (event + one scheduled delivery per subscribed endpoint);
 * sending is the dispatcher's job. No network, no waiting.
 */

type Data = WebhookEventPayload['data']['object'];
const DAY_MS = 86_400_000;

interface PaymentEventRow extends Partial<MbwayCols> {
  id: string;
  method: string;
  payment_methods: string | null;
  mode: Mode;
  amount: number;
  currency: Currency;
  status: WebhookPaymentObject['status'];
  description: string | null;
  customer_email: string | null;
  failure_code: string | null;
  paid_at: string;
  metadata: string | null;
  expires_at: string | null;
  session_created_at: string | null;
}

/** The payment as `GET /v1/payment-sessions/:id` returns it (same fields, same neutral vocabulary), plus `failureCode`. */
export async function paymentObject(ctx: Ctx, accountId: string, paymentId: string): Promise<WebhookPaymentObject | null> {
  const r = await ctx.db.one<PaymentEventRow>(
    `SELECT p.id, p.mode, p.amount, p.currency, p.status, p.description, p.customer_email, p.failure_code, p.created_at AS paid_at, p.method,
            s.metadata, s.expires_at, s.created_at AS session_created_at, s.payment_methods,
            mb.mb_id, mb.mb_status, mb.mb_failure_code, mb.mb_phone, mb.mb_amount, mb.mb_vat, mb.mb_total, mb.mb_rate, mb.mb_expires
       FROM payments p LEFT JOIN checkout_sessions s ON s.id = p.id AND s.account_id = p.account_id
       ${MBWAY_LATERAL}
      WHERE p.id = ? AND p.account_id = ?`,
    paymentId,
    accountId,
  );
  if (!r) return null;
  let metadata: Record<string, string> = {};
  try {
    const m = JSON.parse(r.metadata ?? '{}') as unknown;
    if (m && typeof m === 'object') metadata = m as Record<string, string>;
  } catch {
    /* keep {} */
  }
  const createdAt = r.session_created_at ?? r.paid_at;
  return {
    id: r.id,
    object: 'payment_session',
    mode: r.mode,
    amount: Number(r.amount),
    currency: r.currency,
    status: r.status,
    description: r.description,
    customerEmail: r.customer_email,
    metadata,
    checkoutUrl: `${ctx.env.origins[0]}/pay/${r.id}`,
    // Payments recorded without a link (dashboard simulation) have no expiry: report the usual 24 h window.
    expiresAt: r.expires_at ?? new Date(Date.parse(createdAt) + DAY_MS).toISOString(),
    createdAt,
    failureCode: r.failure_code,
    // Only links that offer MB WAY carry the extra fields, so a card payment keeps exactly the shape it always had.
    ...(methodsOf(r.payment_methods).includes('mbway')
      ? {
          paymentMethods: methodsOf(r.payment_methods),
          ...(r.method === 'card' || r.method === 'mbway' ? { paymentMethod: r.method } : {}),
          mbway: mbwayDtoOf(r),
        }
      : {}),
  };
}

/** The exact JSON text that is stored, signed and sent. Key order is part of the documented shape. */
const envelope = (id: string, mode: Mode, type: WebhookEventType, data: Data, createdAt: string): string =>
  JSON.stringify({ id, object: 'event', type, apiVersion: WEBHOOK_API_VERSION, mode, createdAt, data: { object: data } });

async function insertDelivery(ctx: Ctx, p: { eventId: string; webhookId: string; maxAttempts: number; at: string }): Promise<string> {
  const id = newId('dlv');
  await ctx.db.run(
    "INSERT INTO webhook_deliveries (id, event_id, webhook_id, attempt, max_attempts, status, next_attempt_at, created_at) VALUES (?,?,?,0,?,'scheduled',?,?)",
    id,
    p.eventId,
    p.webhookId,
    p.maxAttempts,
    p.at,
    p.at,
  );
  return id;
}

/** Writes one event and a scheduled delivery for every ENABLED endpoint of this account and mode that subscribes to `type`. Returns the event id, or null when nobody listens. */
async function queue(
  ctx: Ctx,
  accountId: string,
  mode: Mode,
  type: Exclude<WebhookEventType, 'webhook.test'>,
  data: Data,
): Promise<string | null> {
  const subscribers = (
    await ctx.db.all<Pick<HookRow, 'id' | 'events'>>(
      'SELECT id, events FROM webhooks WHERE account_id = ? AND mode = ? AND enabled = 1',
      accountId,
      mode,
    )
  ).filter((h) => (JSON.parse(h.events) as WebhookEventName[]).includes(type as WebhookEventName));
  if (subscribers.length === 0) return null;
  const now = new Date().toISOString();
  const id = newId('evt');
  const payload = envelope(id, mode, type, data, now);
  await ctx.db.tx(async () => {
    await ctx.db.run(
      'INSERT INTO webhook_events (id, account_id, mode, type, payload, created_at) VALUES (?,?,?,?,?,?)',
      id,
      accountId,
      mode,
      type,
      payload,
      now,
    );
    for (const h of subscribers)
      await insertDelivery(ctx, { eventId: id, webhookId: h.id, maxAttempts: WEBHOOK_LIMITS.maxAttempts, at: now });
  });
  return id;
}

/** `payment.succeeded` | `payment.failed`: call right after the payment row reached that status, inside the same transaction. */
export async function emitPaymentEvent(
  ctx: Ctx,
  type: 'payment.succeeded' | 'payment.failed',
  accountId: string,
  paymentId: string,
): Promise<void> {
  const obj = await paymentObject(ctx, accountId, paymentId);
  if (obj) await queue(ctx, accountId, obj.mode, type, obj);
}

export async function emitRefundEvent(
  ctx: Ctx,
  r: {
    accountId: string;
    mode: Mode;
    paymentId: string;
    currency: Currency;
    amount: number;
    totalRefunded: number;
    fullyRefunded: boolean;
    refundId?: string;
  },
): Promise<void> {
  const object: WebhookRefundObject = {
    id: r.refundId ?? newId('ref'),
    object: 'refund',
    paymentId: r.paymentId,
    amount: r.amount,
    currency: r.currency,
    status: 'succeeded',
    totalRefunded: r.totalRefunded,
    fullyRefunded: r.fullyRefunded,
    createdAt: new Date().toISOString(),
  };
  await queue(ctx, r.accountId, r.mode, 'payment.refunded', object);
}

export async function emitPayoutEvent(
  ctx: Ctx,
  type: 'payout.paid' | 'payout.failed',
  accountId: string,
  payout: PayoutDto,
): Promise<void> {
  const object: WebhookPayoutObject = { object: 'payout', ...payout };
  await queue(ctx, accountId, payout.mode, type, object);
}

/** "Send test event": one `webhook.test` event for ONE endpoint (whether or not it is enabled or subscribed). Single attempt, no retries. */
export function queueTestEvent(
  ctx: Ctx,
  hook: Pick<HookRow, 'id' | 'account_id' | 'mode'>,
): Promise<{ eventId: string; deliveryId: string }> {
  const now = new Date().toISOString();
  const eventId = newId('evt');
  const payload = envelope(
    eventId,
    hook.mode,
    'webhook.test',
    { object: 'webhook_test', message: 'This is a test event from Cash.ew.' },
    now,
  );
  return ctx.db.tx(async () => {
    await ctx.db.run(
      'INSERT INTO webhook_events (id, account_id, mode, type, payload, created_at) VALUES (?,?,?,?,?,?)',
      eventId,
      hook.account_id,
      hook.mode,
      'webhook.test',
      payload,
      now,
    );
    return { eventId, deliveryId: await insertDelivery(ctx, { eventId, webhookId: hook.id, maxAttempts: 1, at: now }) };
  });
}

/** "Resend": the same event (same id, same body) to the same endpoint again, as a new delivery with the full retry policy. */
export async function queueResend(ctx: Ctx, webhookId: string, eventId: string): Promise<string> {
  const type = (await ctx.db.one<{ type: string }>('SELECT type FROM webhook_events WHERE id = ?', eventId))?.type;
  const maxAttempts = type === 'webhook.test' ? 1 : WEBHOOK_LIMITS.maxAttempts;
  return insertDelivery(ctx, { eventId, webhookId, maxAttempts, at: new Date().toISOString() });
}
