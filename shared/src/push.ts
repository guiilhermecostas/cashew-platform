import { z } from 'zod';

/**
 * Sale notifications on the phone (ADR-0045): "New transaction! You received $10.00!". The browser hands the page a PUSH SUBSCRIPTION (an address at
 * its own push service plus two keys); the page registers it here, and the server sends one message per paid sale to every subscription of the people
 * who may see payments. The same contract serves the dashboard (`/api/push`) and the staff console (`/api/admin/push`).
 */

/** The languages a notification can be written in (the person's language at the moment they turned it on). */
export const PUSH_LANGS = ['en', 'pt-BR'] as const;
export type PushLang = (typeof PUSH_LANGS)[number];

/** What a browser's push service gives out: base64url strings (the key is a 65-byte P-256 point, the secret 16 bytes). */
const B64URL = /^[A-Za-z0-9_-]+$/;

/** At most this many devices per person: a new one replaces the oldest. */
export const PUSH_MAX_DEVICES = 10;

export const PushSubscribeSchema = z
  .object({
    endpoint: z.string().url().max(1000),
    keys: z
      .object({
        p256dh: z.string().min(80).max(100).regex(B64URL),
        auth: z.string().min(20).max(30).regex(B64URL),
      })
      .strict(),
    lang: z.enum(PUSH_LANGS).default('en'),
  })
  .strict();
export type PushSubscribeRequest = z.infer<typeof PushSubscribeSchema>;

export const PushUnsubscribeSchema = z.object({ endpoint: z.string().url().max(1000) }).strict();
export type PushUnsubscribeRequest = z.infer<typeof PushUnsubscribeSchema>;

/** `GET /push/config`: whether the server can send at all, and the public key the browser needs to subscribe (never a secret). */
export const PushConfigSchema = z.object({
  enabled: z.boolean(),
  publicKey: z.string().nullable(),
});
export type PushConfigDto = z.infer<typeof PushConfigSchema>;
