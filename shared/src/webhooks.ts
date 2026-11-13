import { z } from 'zod';
import { IsoDate, paginated } from './common.js';
import { CURRENCIES } from './currency.js';
import { ModeSchema } from './enums.js';
import { PaymentSessionSchema } from './checkout.js';
import { PayoutSchema } from './payments.js';

/**
 * Outbound webhooks: Cash.ew sends signed HTTPS requests to the merchant's endpoints when something happens in the account.
 * Everything a merchant (or the docs) needs to know about the contract lives here, so the API, the dashboard and the documentation
 * cannot drift apart. Reference for engineers: docs/webhooks.md.
 */

/** Events an endpoint can subscribe to. (`webhook.test` is sent only by "Send test event" and needs no subscription.) */
export const WEBHOOK_EVENTS = ['payment.succeeded', 'payment.failed', 'payment.refunded', 'payout.paid', 'payout.failed'] as const;
export const WebhookEventSchema = z.enum(WEBHOOK_EVENTS);
export type WebhookEventName = z.infer<typeof WebhookEventSchema>;
export const WEBHOOK_EVENT_TYPES = [...WEBHOOK_EVENTS, 'webhook.test'] as const;
export const WebhookEventTypeSchema = z.enum(WEBHOOK_EVENT_TYPES);
export type WebhookEventType = z.infer<typeof WebhookEventTypeSchema>;

/** Version of the event envelope. Sent in every event as `apiVersion`. */
export const WEBHOOK_API_VERSION = '2026-11-01';

/** Prefix of NEW signing secrets. Secrets created before it existed keep working: the whole stored string is the HMAC key. */
export const WEBHOOK_SECRET_PREFIX = 'cwhs_';

export const WEBHOOK_HEADERS = {
  signature: 'Cash.ew-Signature',
  eventId: 'Cash.ew-Event-Id',
  eventType: 'Cash.ew-Event-Type',
  attempt: 'Cash.ew-Delivery-Attempt',
  userAgent: 'Cash.ew-Webhooks/1.0',
} as const;

/** The delivery policy. The server uses these very numbers and the documentation renders them. */
export const WEBHOOK_LIMITS = {
  maxEndpointsPerMode: 5,
  /** Total attempts per delivery: the first one plus seven retries. */
  maxAttempts: 8,
  /** Wait after attempt n (1-based) fails, before attempt n+1. The server adds up to ±10% jitter. */
  retryDelaysSeconds: [60, 300, 1_800, 7_200, 21_600, 43_200, 86_400],
  requestTimeoutSeconds: 10,
  /** Consecutive deliveries that failed for good (all attempts used) before the endpoint is disabled. */
  autoDisableAfter: 20,
  /** After a secret is rolled, the previous one keeps signing for this long. */
  rotationGraceHours: 24,
  /** Receivers must reject signatures whose timestamp is further than this from "now". */
  toleranceSeconds: 300,
  retentionDays: 30,
  maxPayloadBytes: 64 * 1024,
  allowedPorts: [443, 8443],
} as const;

/** http is accepted by the schema only for loopback hosts; the server decides (it requires the development flag, never set in production). */
export const webhookUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine(
    (u) => u.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(u),
    'URL must start with https://',
  );

// ── event envelope ────────────────────────────────────────────────────────────────────────────────────────────
/** A payment as the merchant sees it: the same object as `GET /v1/payment-sessions/:id`, plus the decline reason (null unless failed). */
export const WebhookPaymentObjectSchema = PaymentSessionSchema.extend({ failureCode: z.string().nullable() });
export type WebhookPaymentObject = z.infer<typeof WebhookPaymentObjectSchema>;
export const WebhookRefundObjectSchema = z.object({
  /** Cash.ew refund id (`ref_…`). */
  id: z.string(),
  object: z.literal('refund'),
  paymentId: z.string(),
  /** Amount of THIS refund. */
  amount: z.number().int(),
  currency: z.enum(CURRENCIES),
  status: z.literal('succeeded'),
  /** Everything refunded on the payment so far, this refund included. */
  totalRefunded: z.number().int(),
  fullyRefunded: z.boolean(),
  createdAt: IsoDate,
});
export type WebhookRefundObject = z.infer<typeof WebhookRefundObjectSchema>;
export const WebhookPayoutObjectSchema = PayoutSchema.extend({ object: z.literal('payout') });
export type WebhookPayoutObject = z.infer<typeof WebhookPayoutObjectSchema>;
export const WebhookTestObjectSchema = z.object({ object: z.literal('webhook_test'), message: z.string() });

const envelope = <T extends WebhookEventType, O extends z.ZodTypeAny>(type: T, object: O) =>
  z.object({
    id: z.string().regex(/^evt_[A-Za-z0-9_-]{16,}$/),
    object: z.literal('event'),
    type: z.literal(type),
    apiVersion: z.literal(WEBHOOK_API_VERSION),
    mode: ModeSchema,
    createdAt: IsoDate,
    data: z.object({ object }),
  });

/** What is POSTed to the merchant's endpoint (the raw body is this object serialised as JSON). */
export const WebhookEventPayloadSchema = z.discriminatedUnion('type', [
  envelope('payment.succeeded', WebhookPaymentObjectSchema),
  envelope('payment.failed', WebhookPaymentObjectSchema),
  envelope('payment.refunded', WebhookRefundObjectSchema),
  envelope('payout.paid', WebhookPayoutObjectSchema),
  envelope('payout.failed', WebhookPayoutObjectSchema),
  envelope('webhook.test', WebhookTestObjectSchema),
]);
export type WebhookEventPayload = z.infer<typeof WebhookEventPayloadSchema>;

// ── endpoints & deliveries (dashboard API: /api/developers/webhooks) ───────────────────────────────────────────
export const WEBHOOK_DELIVERY_STATUSES = ['scheduled', 'delivered', 'failed'] as const;
export const WebhookDeliveryStatusSchema = z.enum(WEBHOOK_DELIVERY_STATUSES);
export type WebhookDeliveryStatus = z.infer<typeof WebhookDeliveryStatusSchema>;

/** Short, fixed codes: never raw text from the receiving server. HTTP errors carry their status in `responseStatus`. */
export const WEBHOOK_ERROR_CODES = [
  'http_error',
  'redirect_not_followed',
  'timeout',
  'connection_failed',
  'dns_failed',
  'tls_error',
  'blocked_address',
  'invalid_url',
  'payload_too_large',
  'endpoint_disabled',
  'internal_error',
] as const;
export const WebhookErrorCodeSchema = z.enum(WEBHOOK_ERROR_CODES);
export type WebhookErrorCode = z.infer<typeof WebhookErrorCodeSchema>;

export const WebhookDeliverySchema = z.object({
  id: z.string(),
  eventId: z.string(),
  eventType: WebhookEventTypeSchema,
  status: WebhookDeliveryStatusSchema,
  /** Attempts made so far. */
  attempt: z.number().int(),
  maxAttempts: z.number().int(),
  /** When the next attempt is due (only while `scheduled`). */
  nextAttemptAt: IsoDate.nullable(),
  responseStatus: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  error: WebhookErrorCodeSchema.nullable(),
  createdAt: IsoDate,
  lastAttemptAt: IsoDate.nullable(),
  deliveredAt: IsoDate.nullable(),
});
export type WebhookDeliveryDto = z.infer<typeof WebhookDeliverySchema>;
export const WebhookDeliveryPageSchema = paginated(WebhookDeliverySchema);

export const WEBHOOK_DISABLED_REASONS = ['consecutive_failures'] as const;
export const WebhookSchema = z.object({
  id: z.string(),
  url: z.string(),
  mode: ModeSchema,
  events: z.array(WebhookEventSchema),
  enabled: z.boolean(),
  /** Why the endpoint is disabled when WE disabled it. `null` for enabled endpoints and for ones you switched off yourself. */
  disabledReason: z.enum(WEBHOOK_DISABLED_REASONS).nullable(),
  consecutiveFailures: z.number().int(),
  /** While a rolled secret's predecessor still signs (alongside the new one). */
  previousSecretExpiresAt: IsoDate.nullable(),
  lastDelivery: z
    .object({
      status: WebhookDeliveryStatusSchema,
      eventType: WebhookEventTypeSchema,
      responseStatus: z.number().int().nullable(),
      at: IsoDate,
    })
    .nullable(),
  createdAt: IsoDate,
});
export type WebhookDto = z.infer<typeof WebhookSchema>;

export const ListWebhooksQuerySchema = z.object({ mode: ModeSchema.optional() }).strict();
export const CreateWebhookRequestSchema = z
  .object({ url: webhookUrlSchema, events: z.array(WebhookEventSchema).min(1), mode: ModeSchema.default('test') })
  .strict();
export const PatchWebhookRequestSchema = z.object({ enabled: z.boolean() }).strict();
export const ListDeliveriesQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(200).optional() })
  .strict();

/** `signingSecret` is returned exactly once (creation, rotation). Only an encrypted copy is stored. */
export const CreateWebhookResponseSchema = z.object({ webhook: WebhookSchema, signingSecret: z.string() });
export const RotateWebhookSecretResponseSchema = z.object({
  webhook: WebhookSchema,
  signingSecret: z.string(),
  previousSecretExpiresAt: IsoDate,
});
export const WebhookDeliveryResponseSchema = z.object({ delivery: WebhookDeliverySchema });
export const WebhookEventDetailSchema = z.object({
  id: z.string(),
  type: WebhookEventTypeSchema,
  mode: ModeSchema,
  createdAt: IsoDate,
  /** The exact event that was (or will be) sent: an event envelope (see WebhookEventPayloadSchema), kept loose so the viewer shows it verbatim. */
  payload: z.record(z.unknown()),
});
export type WebhookEventDetailDto = z.infer<typeof WebhookEventDetailSchema>;

// ── documented test vectors ─────────────────────────────────────────────────────────────────────────────────────
/**
 * Fixed inputs with the signature the real signer produces. The API's unit tests assert them against `signing.ts`, and the documentation
 * renders them, so a receiver's code can be checked against the documentation and the documentation can never drift from the signer.
 * `v1 = hex(HMAC-SHA256(secret, "<timestamp>.<body>"))`, the body being the exact bytes (UTF-8) that were sent.
 */
export const WEBHOOK_TEST_VECTORS = [
  {
    name: 'Test event',
    secret: 'cwhs_docs_example_signing_key_do_not_use_0001',
    timestamp: 1767225600,
    body: '{"id":"evt_docsExampleTest0000001","object":"event","type":"webhook.test","apiVersion":"2026-11-01","mode":"test","createdAt":"2026-01-01T00:00:00.000Z","data":{"object":{"object":"webhook_test","message":"This is a test event from Cash.ew."}}}',
    signature: '753e588eb706d98d21277a4ab048bcbd81025055b09ce09f043c61bcccc116e6',
  },
  {
    name: 'Minimal body',
    secret: 'cwhs_docs_example_signing_key_do_not_use_0001',
    timestamp: 1767225600,
    body: '{"id":"evt_docsExamplePaid0000002","type":"payment.succeeded"}',
    signature: '0a4bbf1f9601882b8201174265c78fbe3266b3d6b2fbb94d0787e9f20a372594',
  },
  {
    name: 'Non-ASCII body (UTF-8 bytes are signed)',
    secret: 'cwhs_docs_example_signing_key_do_not_use_0001',
    timestamp: 1767225600,
    body: '{"note":"unicode éà and spaces  kept"}',
    signature: '81a9ba1d2f4697d6d8873a5fc3fabea03d66c7b434bd673841069d11a1f44962',
  },
] as const;
/** During a secret rotation the header carries one `v1=` per active secret. Same timestamp and body as the first vector; the current secret signs first. */
export const WEBHOOK_ROTATION_VECTOR = {
  currentSecret: 'cwhs_docs_example_signing_key_do_not_use_0001',
  previousSecret: 'cwhs_docs_example_previous_key_0002',
  timestamp: 1767225600,
  body: WEBHOOK_TEST_VECTORS[0].body,
  header:
    't=1767225600,v1=753e588eb706d98d21277a4ab048bcbd81025055b09ce09f043c61bcccc116e6,v1=1fdf120dcdc561bd25d6181c624f76ed33b720edd9a49d42933f5f4524b0a084',
} as const;
