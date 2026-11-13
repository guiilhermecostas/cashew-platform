import { z } from 'zod';
import {
  ApiKeySchema,
  CreateApiKeyResponseSchema,
  CreateWebhookResponseSchema,
  OkSchema,
  RotateWebhookSecretResponseSchema,
  WebhookDeliveryPageSchema,
  WebhookDeliveryResponseSchema,
  WebhookEventDetailSchema,
  WebhookSchema,
  type ApiKeyDto,
  type CreateApiKeyRequestSchema,
  type CreateWebhookRequestSchema,
  type Mode,
  type WebhookDto,
} from '@cashew/shared';
import { del, get, patch, post } from '../../lib/api';

export const keysKey = ['developers', 'keys'] as const;
export const webhooksKey = ['developers', 'webhooks'] as const;
export const deliveriesKey = (webhookId: string) => ['developers', 'webhooks', webhookId, 'deliveries'] as const;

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
export const deleteWebhook = (id: string) => del(hook(id), { schema: OkSchema });
/** Needs a recent password confirmation (`recent_auth_required` otherwise). The new secret is in the response, once. */
export const rotateWebhookSecret = (id: string) => post(`${hook(id)}/rotate-secret`, {}, { schema: RotateWebhookSecretResponseSchema });
export const listDeliveries = (id: string, cursor?: string) =>
  get(`${hook(id)}/deliveries`, { schema: WebhookDeliveryPageSchema, query: { limit: 10, cursor } });
export const getWebhookEvent = (id: string, eventId: string) =>
  get(`${hook(id)}/events/${encodeURIComponent(eventId)}`, { schema: WebhookEventDetailSchema });
export const sendTestEvent = (id: string) => post(`${hook(id)}/test`, {}, { schema: WebhookDeliveryResponseSchema });
export const resendDelivery = (id: string, deliveryId: string) =>
  post(`${hook(id)}/deliveries/${encodeURIComponent(deliveryId)}/resend`, {}, { schema: WebhookDeliveryResponseSchema });
