import { z } from 'zod';
import { IsoDate } from './common.js';
import { ModeSchema } from './enums.js';
import { shortText } from './validators.js';

export const ApiKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  mode: ModeSchema,
  /** e.g. "sk_test_" — the visible, non-secret part. */
  prefix: z.string(),
  last4: z.string(),
  createdAt: IsoDate,
  lastUsedAt: IsoDate.nullable(),
  revokedAt: IsoDate.nullable(),
});
export type ApiKeyDto = z.infer<typeof ApiKeySchema>;
// `shortText` also refuses control characters (a NUL byte used to reach the database and answer 500: AUDIT-HTTP-03).
export const CreateApiKeyRequestSchema = z.object({ name: shortText(60), mode: ModeSchema }).strict();
/** `secret` is returned exactly once. We only store a SHA-256 hash. */
export const CreateApiKeyResponseSchema = z.object({ key: ApiKeySchema, secret: z.string() });

/** Dev-only mailbox (disabled when NODE_ENV=production). */
export const DevMailSchema = z.object({
  id: z.string(),
  to: z.string(),
  subject: z.string(),
  text: z.string(),
  /** HTML version of the e-mail (render it only inside a sandboxed iframe). */
  html: z.string().nullable(),
  links: z.array(z.string()),
  createdAt: IsoDate,
});
export type DevMailDto = z.infer<typeof DevMailSchema>;
