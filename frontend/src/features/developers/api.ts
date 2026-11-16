import { z } from 'zod';
import {
  ApiKeySchema,
  CreateApiKeyResponseSchema,
  CreateWebhookResponseSchema,
  OkSchema,
  RotateWebhookSecretResponseSchema,
  WebhookDeliveryPageSchema,
  WebhookDeliveryResponseSchema,
  WebhookDeliveryDetailSchema,
  WebhookSchema,
  type ApiKeyDto,
  type CreateApiKeyRequestSchema,
  type CreateWebhookRequestSchema,
  type Mode,
  type WebhookDto,
  type WebhookEventType,
  type WebhookRetry,
} from '@cashew/shared';
import { del, get, patch, post } from '../../lib/api';

export const keysKey = ['developers', 'keys'] as const;
export const webhooksKey = ['developers', 'webhooks'] as const;
export const deliveriesKey = (webhookId: string) => ['developers', 'webhooks', webhookId, 'deliveries'] as const;
export const deliveryKey = (webhookId: string, deliveryId: string) =>
  ['developers', 'webhooks', webhookId, 'delivery', deliveryId] as const;

const KeysSchema = z.object({ data: z.array(ApiKeySchema) });
const WebhooksSchema = z.object({ data: z.array(WebhookSchema) });

export const listKeys = async (): Promise<ApiKeyDto[]> => (await get('/api/developers/keys', { schema: KeysSchema })).data;
export const createKey = (body: z.infer<typeof CreateApiKeyRequestSchema>) =>
  post('/api/developers/keys', body, { schema: CreateApiKeyResponseSchema });
export const revokeKey = (id: string) => del(`/api/developers/keys/${encodeURIComponent(id)}`, { schema: OkSchema });

const hook = (id: string) => `/api/developers/webhooks/${encodeURIComponent(id)}`;

export const listWebhooks = async (mode: Mode): Promise<WebhookDto[]> =>
  (await get('/api/developers/webhooks', { schema: WebhooksSchema, query: { mode } })).data;
export const createWebhook = (body: z.input<typeof CreateWebhookRequestSchema>) =>
  post('/api/developers/webhooks', body, { schema: CreateWebhookResponseSchema });
export const setWebhookEnabled = (id: string, enabled: boolean) => patch(hook(id), { enabled }, { schema: WebhookSchema });
/** How this endpoint retries a failed delivery (webhooks:manage). */
export const setWebhookRetry = (id: string, retry: WebhookRetry) => patch(hook(id), { retry }, { schema: WebhookSchema });
export const deleteWebhook = (id: string) => del(hook(id), { schema: OkSchema });
/** Needs a recent password confirmation (`recent_auth_required` otherwise). The new secret is in the response, once. */
export const rotateWebhookSecret = (id: string) => post(`${hook(id)}/rotate-secret`, {}, { schema: RotateWebhookSecretResponseSchema });
export interface DeliveryFilters {
  status?: string;
  type?: string;
}
export const listDeliveries = (id: string, filters: DeliveryFilters, cursor?: string) =>
  get(`${hook(id)}/deliveries`, {
    schema: WebhookDeliveryPageSchema,
    query: { limit: 10, cursor, status: filters.status || undefined, type: filters.type || undefined },
  });
/** The eye: one delivery with its request and every attempt with the answer of the receiving server. */
export const getDeliveryDetail = (id: string, deliveryId: string) =>
  get(`${hook(id)}/deliveries/${encodeURIComponent(deliveryId)}`, { schema: WebhookDeliveryDetailSchema });
/** `webhook.test` checks the connection; the other types are samples of the real events (test-mode endpoints only). */
export const sendTestEvent = (id: string, type: WebhookEventType = 'webhook.test') =>
  post(`${hook(id)}/test`, { type }, { schema: WebhookDeliveryResponseSchema });
export const resendDelivery = (id: string, deliveryId: string) =>
  post(`${hook(id)}/deliveries/${encodeURIComponent(deliveryId)}/resend`, {}, { schema: WebhookDeliveryResponseSchema });
