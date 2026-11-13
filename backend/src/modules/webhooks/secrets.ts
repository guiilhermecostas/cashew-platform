import { WEBHOOK_SECRET_PREFIX } from '@cashew/shared';
import type { Env } from '../../config/env.js';
import { decryptField, encryptField, randomToken } from '../../lib/crypto.js';
import type { HookRow } from './dto.js';

/** `cwhs_` + 256 random bits. The prefix is Cash.ew's own (never a processor's); secrets created before it existed keep working unchanged. */
export const newSigningSecret = (): string => `${WEBHOOK_SECRET_PREFIX}${randomToken(32)}`;

// AES-256-GCM with the record id as AAD, so a ciphertext copied to another endpoint (or between the two columns) cannot be decrypted.
export const sealSecret = (env: Pick<Env, 'encryptionKey'>, webhookId: string, secret: string): string =>
  encryptField(env.encryptionKey, secret, `webhook:${webhookId}`);
export const sealPreviousSecret = (env: Pick<Env, 'encryptionKey'>, webhookId: string, secret: string): string =>
  encryptField(env.encryptionKey, secret, `webhook:${webhookId}:previous`);

/** The secrets that sign a request right now: the current one, plus the previous one while its grace period lasts. Plaintext lives only in memory. */
export function activeSecrets(env: Pick<Env, 'encryptionKey'>, row: HookRow, now: Date): string[] {
  const out = [decryptField(env.encryptionKey, row.secret_enc, `webhook:${row.id}`)];
  if (row.secret_enc_previous && row.previous_expires_at && Date.parse(row.previous_expires_at) > now.getTime())
    out.push(decryptField(env.encryptionKey, row.secret_enc_previous, `webhook:${row.id}:previous`));
  return out;
}
