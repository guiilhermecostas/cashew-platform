import type { Db } from '../db/client.js';
import type { Env } from '../config/env.js';
import { newId } from './ids.js';

export interface MailMessage {
  /** Template name for logs and metrics (e.g. `signup_code`). Never contains personal data. */
  kind?: string;
  to: string;
  subject: string;
  text: string;
  /** Optional HTML alternative. Table layout + inline styles only (no scripts, no remote CSS). */
  html?: string;
  links?: string[];
  /**
   * Extra headers, only from the allow-list in `ALLOWED_EXTRA_HEADERS` (bulk mail: `List-Unsubscribe`, `List-Unsubscribe-Post`, `Precedence`). Names and
   * values are checked for line breaks by the transport: a header can never be used to inject another header or a recipient.
   */
  headers?: Record<string, string>;
}
export const ALLOWED_EXTRA_HEADERS = ['List-Unsubscribe', 'List-Unsubscribe-Post', 'Precedence'] as const;
/** What `/readyz` needs to know about the mail transport. Contains no secrets, hosts or error texts. */
export interface MailHealth {
  driver: 'console' | 'smtp';
  /**
   * `ok`: delivering (or the dev mailbox). `failing`: the transport has not worked since boot (misconfigured credentials, TLS, DNS...).
   * `degraded`: it worked before but the latest attempts failed (provider outage): reported, but never a reason to restart the service.
   */
  state: 'ok' | 'failing' | 'degraded';
  sent: number;
  failed: number;
  retried: number;
  queued: number;
}

export interface Mailer {
  /**
   * Hands the message to the transport. Rejects only when the message itself is invalid (header injection, bad address) or the queue is full.
   * Delivery happens in the background (with retries): a slow provider never slows a request down.
   */
  send(m: MailMessage): Promise<void>;
  /** Checks the transport at boot (SMTP: connect + STARTTLS + AUTH). Never throws; the result shows up in `health()`. */
  start?(): Promise<void>;
  health?(): MailHealth;
  /** Waits (bounded) for queued messages, then closes connections. Called on shutdown. */
  close?(): Promise<void>;
}

/**
 * Development mailer: prints to the console and stores the message in `dev_outbox` (readable at /dev/mailbox).
 * In production this driver is refused; production uses `SmtpMailer` (MAIL_DRIVER=smtp, see docs/deployment.md).
 */
export class ConsoleMailer implements Mailer {
  constructor(
    private db: Db,
    private env: Env,
    private log: { info: (o: unknown, m?: string) => void },
  ) {
    if (env.isProd) throw new Error('ConsoleMailer cannot be used in production. Set MAIL_DRIVER=smtp (see docs/deployment.md).');
  }
  health(): MailHealth {
    return { driver: 'console', state: 'ok', sent: 0, failed: 0, retried: 0, queued: 0 };
  }
  async send(m: MailMessage): Promise<void> {
    await this.db.run(
      'INSERT INTO dev_outbox (id, to_addr, subject, body, html, links, created_at) VALUES (?,?,?,?,?,?,?)',
      newId('mail'),
      m.to,
      m.subject,
      m.text,
      m.html ?? null,
      JSON.stringify(m.links ?? []),
      new Date().toISOString(),
    );
    if (!this.env.isTest) this.log.info({ to: m.to, subject: m.subject, links: m.links }, '✉  dev mail');
  }
}
