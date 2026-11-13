import type { FastifyBaseLogger } from 'fastify';
import type { Env } from '../config/env.js';
import type { Db } from '../db/client.js';
import type { GatewayRegistry } from '../modules/gateway/registry.js';
import type { WebhookSender } from '../modules/webhooks/sender.js';
import type { AuditService } from './audit.js';
import type { Mailer } from './mailer.js';

/** Dependencies shared by every module. Created once in `buildApp` and exposed as `app.ctx`. */
export interface Ctx {
  env: Env;
  db: Db;
  audit: AuditService;
  mailer: Mailer;
  /** Payment gateways per mode (Stripe or the built-in sandbox). */
  gateways: GatewayRegistry;
  /** The only code that sends outbound webhook requests. The real one enforces the egress rules; tests inject a fake. */
  webhookSender: WebhookSender;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
}
