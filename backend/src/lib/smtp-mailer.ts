import { randomUUID } from 'node:crypto';
import { createTransport, type Transporter } from 'nodemailer';
import type { SmtpConfig } from '../config/env.js';
import { assertHeaderSafe, domainOf, maskEmail, parseMailbox } from './mailbox.js';
import { htmlFromText } from './mail-templates.js';
import { ALLOWED_EXTRA_HEADERS, type MailHealth, type MailMessage, type Mailer } from './mailer.js';

/**
 * Production mailer: SMTP through nodemailer (works with Resend, Postmark, Amazon SES, ... see docs/deployment.md).
 *
 * - TLS is mandatory: implicit TLS (SMTP_SECURE=true, port 465) or STARTTLS that the server MUST offer (`requireTLS`, port 587). The server
 *   certificate is always verified (TLS >= 1.2); there is no switch to turn that off.
 * - `send()` validates the message synchronously and queues it; delivery (with bounded retries) runs in the background so a slow provider can
 *   never slow a request down. Transient errors (4xx replies, network trouble) are retried with exponential backoff and jitter; permanent
 *   errors (5xx replies, bad credentials, TLS failures) are not.
 * - Nothing sensitive is ever logged: no subject (it carries the code), no body, no links, no full recipient, no provider error text.
 *   A log line has the message id, the masked recipient, the template kind, the outcome, the attempt and a coarse error category.
 */

export type MailErrorCategory = 'auth' | 'tls' | 'connect' | 'timeout' | 'dns' | 'rejected' | 'invalid' | 'temporary' | 'unknown';

export interface SmtpErrorInfo {
  category: MailErrorCategory;
  /** SMTP reply code (e.g. 421, 550) when the server answered. */
  responseCode?: number;
  /** Worth another attempt? 4xx replies and network errors yes; 5xx, credentials, TLS and invalid messages no. */
  transient: boolean;
  /** Says something about the transport (credentials, TLS, network, provider outage) rather than about one recipient. */
  serviceFault: boolean;
}

const NETWORK_CODES: Record<string, MailErrorCategory> = {
  ECONNECTION: 'connect',
  ECONNREFUSED: 'connect',
  ECONNRESET: 'connect',
  EPIPE: 'connect',
  EHOSTUNREACH: 'connect',
  ENETUNREACH: 'connect',
  ESOCKET: 'connect',
  ETIMEDOUT: 'timeout',
  ESOCKETTIMEDOUT: 'timeout',
  EDNS: 'dns',
  ENOTFOUND: 'dns',
  EAI_AGAIN: 'dns',
};

/** Maps a nodemailer/Node error to something safe to log and to a retry decision. Reads codes only, never the message text. */
export function classifySmtpError(err: unknown): SmtpErrorInfo {
  const e = (err ?? {}) as { code?: unknown; responseCode?: unknown; name?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  const rc = typeof e.responseCode === 'number' ? e.responseCode : undefined;
  const withRc = rc === undefined ? {} : { responseCode: rc };
  if (e.name === 'HeaderInjectionError') return { category: 'invalid', transient: false, serviceFault: false };
  if (code === 'EAUTH')
    return rc !== undefined && rc >= 400 && rc < 500
      ? { category: 'temporary', ...withRc, transient: true, serviceFault: true }
      : { category: 'auth', ...withRc, transient: false, serviceFault: true };
  if (code === 'ETLS') return { category: 'tls', transient: false, serviceFault: true };
  if (code === 'ECONNECTION' && rc === undefined) return { category: 'connect', transient: true, serviceFault: true };
  if (rc !== undefined) {
    if (rc >= 400 && rc < 500) return { category: 'temporary', ...withRc, transient: true, serviceFault: true };
    if (rc >= 500) {
      // 535/534/530 = credentials or policy: a fault of the transport. 55x on RCPT = this recipient only.
      const transport = rc === 530 || rc === 534 || rc === 535 || rc === 538;
      return { category: transport ? 'auth' : 'rejected', ...withRc, transient: false, serviceFault: transport };
    }
  }
  const net = NETWORK_CODES[code];
  if (net) return { category: net, transient: true, serviceFault: true };
  if (code === 'EMESSAGE' || code === 'EENVELOPE' || code === 'EPROTOCOL')
    return { category: 'rejected', ...withRc, transient: false, serviceFault: false };
  return { category: 'unknown', transient: false, serviceFault: false };
}

interface LogLike {
  info: (o: unknown, m?: string) => void;
  warn: (o: unknown, m?: string) => void;
  error: (o: unknown, m?: string) => void;
}

export interface SmtpMailerOptions {
  /** Public origin of the app (APP_ORIGIN): the branded template's logo URL is derived from it for messages without their own HTML. */
  origin: string;
  log: LogLike;
  /** Total attempts per message, first one included. Default 3. */
  maxAttempts?: number;
  /** First retry delay in ms, doubled each time (with +-25 % jitter). Default 1000. */
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Messages waiting + in flight. Beyond this `send()` rejects (the queue is memory only). Default 500. */
  maxQueue?: number;
  /** How often to re-check a transport that failed its boot check. Default 60 s. */
  reverifyEveryMs?: number;
  /** Tests only: extra TLS trust (a private CA). There is deliberately no way to disable certificate verification. */
  tlsCa?: string | Buffer;
  /** Tests only. */
  timeouts?: { connectionMs?: number; greetingMs?: number; socketMs?: number };
}

interface Job {
  id: string;
  kind: string;
  to: string;
  masked: string;
  mail: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
    messageId: string;
    headers: Record<string, string>;
    replyTo?: string;
  };
}

/** The extra headers a message may carry: only the allow-listed names, with values free of control characters (no header injection). */
function extraHeaders(h: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!h) return out;
  for (const [name, value] of Object.entries(h)) {
    if (!(ALLOWED_EXTRA_HEADERS as readonly string[]).includes(name)) throw new Error(`header ${name} is not allowed`);
    assertHeaderSafe(name, value);
    out[name] = value;
  }
  return out;
}

const DEGRADE_AFTER = 3;

export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;
  private readonly cfg: SmtpConfig;
  private readonly opts: Required<Pick<SmtpMailerOptions, 'maxAttempts' | 'baseDelayMs' | 'maxDelayMs' | 'maxQueue' | 'reverifyEveryMs'>> &
    SmtpMailerOptions;
  private readonly log: LogLike;
  private readonly queue: Job[] = [];
  private active = 0;
  private readonly concurrency = 3;
  private closed = false;
  private everOk = false;
  private verified = false;
  private consecutiveFaults = 0;
  private sent = 0;
  private failed = 0;
  private retried = 0;
  private idleWaiters: Array<() => void> = [];
  private reverifyTimer: NodeJS.Timeout | null = null;
  private readonly timers = new Set<NodeJS.Timeout>();

  constructor(cfg: SmtpConfig, opts: SmtpMailerOptions) {
    this.cfg = cfg;
    this.log = opts.log;
    this.opts = { maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 15_000, maxQueue: 500, reverifyEveryMs: 60_000, ...opts };
    this.transport = createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      // Plain connection: STARTTLS is mandatory. A server that does not offer it (or a stripped STARTTLS) makes the send fail instead of going out in clear.
      requireTLS: !cfg.secure,
      ...(cfg.user ? { auth: { user: cfg.user, pass: cfg.pass! } } : {}),
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(opts.tlsCa ? { ca: opts.tlsCa } : {}) },
      // Pooling: a few warm connections, recycled often; provider rate limits are respected via rateLimit.
      pool: true,
      maxConnections: this.concurrency,
      maxMessages: 100,
      rateDelta: 1000,
      rateLimit: 10,
      connectionTimeout: opts.timeouts?.connectionMs ?? 10_000,
      greetingTimeout: opts.timeouts?.greetingMs ?? 10_000,
      socketTimeout: opts.timeouts?.socketMs ?? 30_000,
      dnsTimeout: 10_000,
      // Hardening: a message can never make the mailer read a local file or fetch a URL.
      disableFileAccess: true,
      disableUrlAccess: true,
      // Do not advertise the library; the EHLO name is the sender's own domain.
      name: domainOf(cfg.from.address),
      logger: false,
    });
    // Do not let the transport's own EventEmitter errors crash the process.
    this.transport.on('error', () => undefined);
  }

  /** Boot check: connect, STARTTLS, AUTH. Never throws. A failure is logged (no secrets) and re-checked every minute until it works. */
  async start(): Promise<void> {
    if (this.verified || this.closed) return;
    try {
      await this.transport.verify();
      this.verified = this.everOk = true;
      this.consecutiveFaults = 0;
      this.log.info(
        { host: this.cfg.host, port: this.cfg.port, tls: this.cfg.secure ? 'implicit' : 'starttls' },
        'mail transport verified',
      );
    } catch (err) {
      const info = classifySmtpError(err);
      this.log.error(
        { category: info.category, responseCode: info.responseCode, host: this.cfg.host, port: this.cfg.port, hint: HINTS[info.category] },
        'MAIL TRANSPORT CHECK FAILED: sign-up codes and other e-mails cannot be delivered until this is fixed (check SMTP_* and MAIL_FROM)',
      );
      if (!this.closed) {
        this.reverifyTimer = setTimeout(() => void this.start(), this.opts.reverifyEveryMs);
        this.reverifyTimer.unref();
      }
    }
  }

  health(): MailHealth {
    const state = !this.everOk ? 'failing' : this.consecutiveFaults >= DEGRADE_AFTER ? 'degraded' : 'ok';
    return { driver: 'smtp', state, sent: this.sent, failed: this.failed, retried: this.retried, queued: this.queue.length + this.active };
  }

  async send(m: MailMessage): Promise<void> {
    if (this.closed) throw new Error('mailer is closed');
    const job = this.prepare(m);
    if (this.queue.length + this.active >= this.opts.maxQueue) {
      this.failed++;
      this.log.error({ mailId: job.id, kind: job.kind, to: job.masked, outcome: 'dropped', reason: 'queue_full' }, 'mail dropped');
      throw new Error('mail queue is full');
    }
    this.queue.push(job);
    this.pump();
  }

  /** Resolves when the queue is empty and nothing is in flight (tests, shutdown). */
  idle(): Promise<void> {
    if (this.queue.length + this.active === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  async close(timeoutMs = 5000): Promise<void> {
    this.closed = true;
    if (this.reverifyTimer) clearTimeout(this.reverifyTimer);
    await Promise.race([this.idle(), new Promise<void>((r) => setTimeout(r, timeoutMs).unref())]);
    for (const t of this.timers) clearTimeout(t);
    this.transport.close();
  }

  /** Validation + header assembly. Throws on anything that could inject a header or a recipient. */
  private prepare(m: MailMessage): Job {
    assertHeaderSafe('subject', m.subject);
    assertHeaderSafe('recipient', m.to);
    const rcpt = parseMailbox(m.to);
    if (!rcpt || rcpt.name) throw new Error('recipient must be a plain e-mail address');
    const id = randomUUID();
    const from = this.cfg.from.name ? `"${this.cfg.from.name.replace(/"/g, '')}" <${this.cfg.from.address}>` : this.cfg.from.address;
    const html = m.html ?? htmlFromText(this.opts.origin, m.subject, m.text, m.links ?? []);
    return {
      id,
      kind: m.kind ?? 'other',
      to: rcpt.address,
      masked: maskEmail(rcpt.address),
      mail: {
        from,
        to: rcpt.address,
        subject: m.subject,
        text: m.text,
        html,
        // The Message-ID uses the sender's domain (receivers compare it with the From domain).
        messageId: `<${id}@${domainOf(this.cfg.from.address)}>`,
        headers: {
          // Automatic transactional message: do not send out-of-office replies or auto-replies to it.
          'Auto-Submitted': 'auto-generated',
          'X-Auto-Response-Suppress': 'All',
          ...extraHeaders(m.headers),
        },
        ...(this.cfg.replyTo ? { replyTo: this.cfg.replyTo } : {}),
      },
    };
  }

  private pump(): void {
    while (this.active < this.concurrency && this.queue.length > 0) {
      const job = this.queue.shift()!;
      this.active++;
      void this.deliver(job).finally(() => {
        this.active--;
        this.pump();
        if (this.queue.length + this.active === 0) this.idleWaiters.splice(0).forEach((r) => r());
      });
    }
  }

  private async deliver(job: Job): Promise<void> {
    const started = Date.now();
    for (let attempt = 1; ; attempt++) {
      try {
        await this.transport.sendMail({ ...job.mail, xMailer: false });
        this.sent++;
        this.verified = this.everOk = true;
        this.consecutiveFaults = 0;
        this.log.info({ mailId: job.id, kind: job.kind, to: job.masked, outcome: 'sent', attempt, ms: Date.now() - started }, 'mail sent');
        return;
      } catch (err) {
        const info = classifySmtpError(err);
        if (info.serviceFault) this.consecutiveFaults++;
        const base = { mailId: job.id, kind: job.kind, to: job.masked, attempt, category: info.category, responseCode: info.responseCode };
        if (info.transient && attempt < this.opts.maxAttempts && !this.closed) {
          this.retried++;
          const delay = this.backoff(attempt);
          this.log.warn({ ...base, outcome: 'retry', retryInMs: delay }, 'mail attempt failed, will retry');
          await new Promise<void>((resolve) => {
            const t = setTimeout(() => {
              this.timers.delete(t);
              resolve();
            }, delay);
            this.timers.add(t);
          });
          continue;
        }
        this.failed++;
        this.log.error({ ...base, outcome: 'failed', transient: info.transient, hint: HINTS[info.category] }, 'mail delivery failed');
        return;
      }
    }
  }

  private backoff(attempt: number): number {
    const exp = Math.min(this.opts.maxDelayMs, this.opts.baseDelayMs * 2 ** (attempt - 1));
    return Math.round(exp * (0.75 + Math.random() * 0.5));
  }
}

/** Short operator hints for the logs. Fixed texts: no data from the provider's reply is ever copied. */
const HINTS: Record<MailErrorCategory, string> = {
  auth: 'SMTP_USER / SMTP_PASS were refused, or the sender is not allowed for this account',
  tls: 'TLS handshake or certificate check failed: check SMTP_HOST, SMTP_PORT and SMTP_SECURE (465 = true, 587 = false)',
  connect: 'cannot reach the SMTP server: check SMTP_HOST / SMTP_PORT and that the provider is up',
  timeout: 'the SMTP server did not answer in time',
  dns: 'SMTP_HOST does not resolve',
  rejected: 'the server rejected the message or the recipient (permanent)',
  invalid: 'the message was invalid',
  temporary: 'the server answered with a temporary error (4xx)',
  unknown: 'unexpected error',
};
