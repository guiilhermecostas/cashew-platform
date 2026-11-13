import { loadEnv } from '../config/env.js';
import { dbFromEnv } from '../db/connect.js';
import { assertSchemaCurrent } from '../db/migrate.js';
import { AuditService } from '../lib/audit.js';
import type { Ctx } from '../lib/context.js';
import { ConsoleMailer } from '../lib/mailer.js';
import { GatewayRegistry } from '../modules/gateway/registry.js';
import { createWebhookSender } from '../modules/webhooks/sender.js';

/** Shared start-up for developer scripts. These scripts create verified users and approve KYC, so they must never run against production. */
export async function openCtx(): Promise<{ ctx: Ctx; close: () => Promise<void> }> {
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing to run: this script is for local development only (NODE_ENV=production).');
    process.exit(1);
  }
  const env = loadEnv();
  if (env.isProd) {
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
  const mailer = new ConsoleMailer(db, env, { info: () => undefined });
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined };
  return {
    ctx: {
      env,
      db,
      audit: new AuditService(db),
      mailer,
      gateways: GatewayRegistry.fromEnv(env),
      webhookSender: createWebhookSender(env),
      log,
    },
    close: () => db.close(),
  };
}
