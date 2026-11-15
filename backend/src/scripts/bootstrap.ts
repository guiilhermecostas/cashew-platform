import { loadEnv } from '../config/env.js';
import { dbFromEnv } from '../db/connect.js';
import { assertSchemaCurrent } from '../db/migrate.js';
import { AuditService } from '../lib/audit.js';
import { setProcessKeyring } from '../lib/keyring.js';
import type { Ctx } from '../lib/context.js';
import { ConsoleMailer } from '../lib/mailer.js';
import { GatewayRegistry } from '../modules/gateway/registry.js';
import { createWebhookSender } from '../modules/webhooks/sender.js';

/**
 * Shared start-up for scripts. The developer scripts create verified users and approve KYC, so they refuse to run in production; the staff
 * console scripts (`admin:create`, `admin:reset`) pass `allowProduction`: creating the first administrator is their whole point.
 */
export async function openCtx(opts: { allowProduction?: boolean } = {}): Promise<{ ctx: Ctx; close: () => Promise<void> }> {
  if (process.env.NODE_ENV === 'production' && !opts.allowProduction) {
    console.error('Refusing to run: this script is for local development only (NODE_ENV=production).');
    process.exit(1);
  }
  const env = loadEnv();
  if (env.isProd && !opts.allowProduction) {
    console.error('Refusing to run in production.');
    process.exit(1);
  }
  const db = dbFromEnv(env);
  try {
    await assertSchemaCurrent(db);
  } catch (e) {
    await db.close();
    throw e;
  }
  setProcessKeyring(env.encryptionKey);
  const mailer = new ConsoleMailer(db, env, { info: () => undefined });
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined };
  return {
    ctx: {
      env,
      db,
      audit: new AuditService(db, env.encryptionKey),
      mailer,
      gateways: GatewayRegistry.fromEnv(env),
      webhookSender: createWebhookSender(env),
      log,
    },
    close: () => db.close(),
  };
}
