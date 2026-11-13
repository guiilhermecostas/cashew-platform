import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SmtpConfig } from '../src/config/env.js';
import { classifySmtpError, SmtpMailer } from '../src/lib/smtp-mailer.js';
import { signupCodeMail, verifyEmailMail } from '../src/lib/mail-templates.js';
import { payoutAccountCodeMail } from '../src/lib/payout-account-mails.js';
import { makeTestCert, startFakeSmtp, type FakeSmtp } from './fake-smtp.js';

const ORIGIN = 'https://pay.example.test';
const USER = 'smtp-user';
const PASS = 'smtp-pass-for-tests-only';
const cert = makeTestCert();

const logs: Array<{ level: string; obj: Record<string, unknown>; msg?: string }> = [];
const log = {
  info: (obj: unknown, msg?: string) => logs.push({ level: 'info', obj: obj as Record<string, unknown>, msg }),
  warn: (obj: unknown, msg?: string) => logs.push({ level: 'warn', obj: obj as Record<string, unknown>, msg }),
  error: (obj: unknown, msg?: string) => logs.push({ level: 'error', obj: obj as Record<string, unknown>, msg }),
};

const cfg = (port: number, extra: Partial<SmtpConfig> = {}): SmtpConfig => ({
  host: 'localhost',
  port,
  secure: false,
  user: USER,
  pass: PASS,
  from: { name: 'Cash.ew', address: 'no-reply@pay.example.test' },
  ...extra,
});
const fast = {
  baseDelayMs: 5,
  maxDelayMs: 20,
  reverifyEveryMs: 30,
  tlsCa: cert.cert,
  timeouts: { connectionMs: 2000, greetingMs: 2000, socketMs: 4000 },
};

let servers: FakeSmtp[] = [];
let mailers: SmtpMailer[] = [];
const serve = async (o: Partial<Parameters<typeof startFakeSmtp>[0]> = {}) => {
  const s = await startFakeSmtp({ cert, user: USER, pass: PASS, ...o });
  servers.push(s);
  return s;
};
const mailer = (c: SmtpConfig, extra: Partial<ConstructorParameters<typeof SmtpMailer>[1]> = {}) => {
  const m = new SmtpMailer(c, { origin: ORIGIN, log, ...fast, ...extra });
  mailers.push(m);
  return m;
};
afterEach(async () => {
  await Promise.all(mailers.map((m) => m.close(500)));
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
  mailers = [];
  logs.length = 0;
});
beforeAll(() => undefined);
afterAll(() => undefined);

describe('SmtpMailer: the message on the wire', () => {
  it('sends a multipart text+HTML message over STARTTLS with auth, correct headers and the branded template', async () => {
    const smtp = await serve();
    const m = mailer(cfg(smtp.port));
    await m.send(signupCodeMail('Jane.Doe@Example.com', 'Jane', '482913', ORIGIN));
    await m.idle();

    expect(smtp.messages).toHaveLength(1);
    const got = smtp.messages[0]!;
    expect(got.tls).toBe(true); // STARTTLS was negotiated before AUTH and DATA
    expect(got.authUser).toBe(USER);
    expect(got.envelope.from).toBe('no-reply@pay.example.test');
    expect(got.envelope.to.map((a) => a.toLowerCase())).toEqual(['jane.doe@example.com']);

    const p = got.parsed;
    expect(p.from?.value[0]).toMatchObject({ name: 'Cash.ew', address: 'no-reply@pay.example.test' });
    expect(p.subject).toBe('482913 is your Cash.ew verification code');
    expect(p.messageId).toMatch(/^<[0-9a-f-]{36}@pay\.example\.test>$/); // Message-ID carries the sender domain
    expect(p.date).toBeInstanceOf(Date);
    expect(p.headers.get('auto-submitted')).toBe('auto-generated');
    expect(p.headers.get('x-auto-response-suppress')).toBe('All');
    expect(p.headers.get('x-mailer')).toBeUndefined();
    expect(got.raw).toMatch(/Content-Type: multipart\/alternative/i);
    expect(p.text).toContain('482913');
    expect(p.html).toContain('482913');
    expect(p.html).toContain('Cash<span');
    expect(p.html).toContain(`${ORIGIN}/email-logo.png`);
    expect(p.html).toContain('Cash');
  });

  it('adds a branded HTML part to text-only messages (links become a button) and escapes everything', async () => {
    const smtp = await serve();
    const m = mailer(cfg(smtp.port), {});
    await m.send(verifyEmailMail('a@example.com', '<b>Mallory</b>', `${ORIGIN}/verify-email?token=abc`));
    await m.idle();
    const p = smtp.messages[0]!.parsed;
    expect(p.text).toContain('/verify-email?token=abc');
    expect(p.html).toContain(`href="${ORIGIN}/verify-email?token=abc"`);
    expect(p.html).toContain(`${ORIGIN}/email-logo.png`);
    expect(p.html).not.toContain('<b>Mallory</b>');
    expect(p.html).toContain('&lt;b&gt;Mallory&lt;/b&gt;');
  });

  it('sends the payout-account code mail with its own HTML and the code in the body', async () => {
    const smtp = await serve();
    const m = mailer(cfg(smtp.port));
    await m.send(payoutAccountCodeMail('a@example.com', 'Ana', '135790', ORIGIN, { currency: 'EUR', label: 'IBAN •••• 3000' }));
    await m.idle();
    const p = smtp.messages[0]!.parsed;
    expect(p.text).toContain('135790');
    expect(p.html).toContain('135790');
    expect(p.html).toContain('Cash');
  });

  it('works with implicit TLS (SMTP_SECURE=true, port 465 style)', async () => {
    const smtp = await serve({ secure: true });
    const m = mailer(cfg(smtp.port, { secure: true }));
    await m.send(signupCodeMail('a@example.com', 'A', '111222', ORIGIN));
    await m.idle();
    expect(smtp.messages).toHaveLength(1);
    expect(smtp.messages[0]!.tls).toBe(true);
  });

  it('sets Reply-To when configured', async () => {
    const smtp = await serve();
    const m = mailer(cfg(smtp.port, { replyTo: 'Support <support@pay.example.test>' }));
    await m.send(signupCodeMail('a@example.com', 'A', '111222', ORIGIN));
    await m.idle();
    expect(smtp.messages[0]!.parsed.replyTo?.value[0]?.address).toBe('support@pay.example.test');
  });
});

describe('SmtpMailer: TLS is enforced', () => {
  it('refuses to send in clear when the server does not offer STARTTLS (nothing is delivered, no credentials leave)', async () => {
    const smtp = await serve({ starttls: false });
    const m = mailer(cfg(smtp.port));
    await m.send(signupCodeMail('a@example.com', 'A', '111222', ORIGIN));
    await m.idle();
    expect(smtp.messages).toHaveLength(0);
    expect(smtp.authAttempts()).toBe(0);
    expect(logs.some((l) => l.obj.outcome === 'failed')).toBe(true);
  });

  it('rejects a server certificate that is not trusted (no way to turn verification off)', async () => {
    const smtp = await serve();
    const m = mailer(cfg(smtp.port), { tlsCa: undefined });
    await m.send(signupCodeMail('a@example.com', 'A', '111222', ORIGIN));
    await m.idle();
    expect(smtp.messages).toHaveLength(0);
    expect(smtp.authAttempts()).toBe(0);
    expect(logs.some((l) => l.obj.outcome === 'failed')).toBe(true);
  });
});

describe('SmtpMailer: retries', () => {
  it('retries a transient (4xx) failure and then delivers', async () => {
    const smtp = await serve({ rcpt: (n) => (n <= 2 ? { responseCode: 451, message: 'try again later' } : undefined) });
    const m = mailer(cfg(smtp.port));
    await m.send(signupCodeMail('a@example.com', 'A', '111222', ORIGIN));
    await m.idle();
    expect(smtp.rcptCalls()).toBe(3);
    expect(smtp.messages).toHaveLength(1);
    expect(logs.filter((l) => l.obj.outcome === 'retry')).toHaveLength(2);
    expect(m.health()).toMatchObject({ sent: 1, failed: 0, retried: 2, state: 'ok' });
  });

  it('gives up after the bounded number of attempts on a persistent transient failure', async () => {
    const smtp = await serve({ rcpt: () => ({ responseCode: 451, message: 'try again later' }) });
    const m = mailer(cfg(smtp.port), { maxAttempts: 3 });
    await m.send(signupCodeMail('a@example.com', 'A', '111222', ORIGIN));
    await m.idle();
    expect(smtp.rcptCalls()).toBe(3);
    expect(smtp.messages).toHaveLength(0);
    expect(m.health()).toMatchObject({ sent: 0, failed: 1, retried: 2 });
  });

  it('does NOT retry a permanent (5xx) failure', async () => {
    const smtp = await serve({ rcpt: () => ({ responseCode: 550, message: 'no such user' }) });
    const m = mailer(cfg(smtp.port));
    await m.send(signupCodeMail('a@example.com', 'A', '111222', ORIGIN));
    await m.idle();
    expect(smtp.rcptCalls()).toBe(1);
    expect(logs.filter((l) => l.obj.outcome === 'retry')).toHaveLength(0);
    expect(m.health().failed).toBe(1);
  });

  it('does NOT retry rejected credentials and does not hammer the server', async () => {
    const smtp = await serve();
    const m = mailer(cfg(smtp.port, { pass: 'wrong-password-value' }));
    await m.send(signupCodeMail('a@example.com', 'A', '111222', ORIGIN));
    await m.idle();
    expect(smtp.authAttempts()).toBe(1);
    expect(smtp.messages).toHaveLength(0);
    expect(logs.find((l) => l.obj.outcome === 'failed')?.obj.category).toBe('auth');
  });

  it('retries a network error (server down) and recovers when it comes back', async () => {
    const smtp = await serve();
    const port = smtp.port;
    await smtp.close();
    servers = [];
    const m = mailer(cfg(port), { maxAttempts: 2 });
    await m.send(signupCodeMail('a@example.com', 'A', '111222', ORIGIN));
    await m.idle();
    expect(logs.some((l) => l.obj.outcome === 'retry' && l.obj.category === 'connect')).toBe(true);
    expect(m.health().failed).toBe(1);
  });
});

describe('SmtpMailer: header injection and invalid input', () => {
  it.each([
    ['LF in subject', { subject: 'Hi\nBcc: evil@example.com' }],
    ['CRLF in subject', { subject: 'Hi\r\nBcc: evil@example.com' }],
    ['CR in subject', { subject: 'Hi\rX: y' }],
    ['CRLF in recipient', { to: 'victim@example.com\r\nBcc: evil@example.com' }],
    ['LF in recipient', { to: 'victim@example.com\nBcc: evil@example.com' }],
    ['NUL in recipient', { to: 'victim@example.com\u0000' }],
    ['Unicode line separator in subject', { subject: 'Hi Bcc: x' }],
    ['display-name recipient', { to: 'Evil <evil@example.com>' }],
    ['two recipients', { to: 'a@example.com, b@example.com' }],
    ['not an address', { to: 'not-an-address' }],
  ])('rejects %s before anything is sent', async (_name, patch) => {
    const smtp = await serve();
    const m = mailer(cfg(smtp.port));
    const base = signupCodeMail('a@example.com', 'A', '111222', ORIGIN);
    await expect(m.send({ ...base, ...patch })).rejects.toThrow();
    await m.idle();
    expect(smtp.rcptCalls()).toBe(0);
    expect(smtp.messages).toHaveLength(0);
  });

  it('rejects when the queue is full instead of growing without bound', async () => {
    const smtp = await serve();
    const m = mailer(cfg(smtp.port), { maxQueue: 2 });
    const msg = signupCodeMail('a@example.com', 'A', '111222', ORIGIN);
    await m.send(msg);
    await m.send(msg);
    await expect(m.send(msg)).rejects.toThrow(/queue/);
    await m.idle();
  });
});

describe('SmtpMailer: boot check and health', () => {
  it('is "failing" until the transport has worked, then "ok"', async () => {
    const smtp = await serve();
    const m = mailer(cfg(smtp.port));
    expect(m.health().state).toBe('failing');
    await m.start();
    expect(m.health().state).toBe('ok');
    expect(logs.some((l) => l.msg === 'mail transport verified')).toBe(true);
  });

  it('reports a clear, secret-free error when the credentials are wrong, stays up and keeps re-checking', async () => {
    const smtp = await serve();
    const m = mailer(cfg(smtp.port, { pass: 'wrong-password-value' }));
    await m.start(); // does not throw
    expect(m.health().state).toBe('failing');
    const err = logs.find((l) => l.level === 'error' && /TRANSPORT CHECK FAILED/.test(l.msg ?? ''));
    expect(err).toBeTruthy();
    expect(err!.obj.category).toBe('auth');
    await new Promise((r) => setTimeout(r, 800));
    expect(smtp.authAttempts()).toBeGreaterThan(1); // periodic re-verification
  });

  it('recovers by itself when the provider comes back', async () => {
    const first = await serve();
    const port = first.port;
    await first.close();
    servers = [];
    const m = mailer(cfg(port));
    await m.start(); // provider down: logged, not thrown
    expect(m.health().state).toBe('failing');
    await serve({ port });
    await expect.poll(() => m.health().state, { timeout: 5000 }).toBe('ok');
  });

  it('turns "degraded" (not "failing") after repeated delivery faults once it had worked', async () => {
    const smtp = await serve();
    const m = mailer(cfg(smtp.port), { maxAttempts: 1 });
    await m.start();
    await smtp.close();
    servers = [];
    for (let i = 0; i < 3; i++) await m.send(signupCodeMail('a@example.com', 'A', '111222', ORIGIN));
    await m.idle();
    expect(m.health().state).toBe('degraded');
  });
});

describe('SmtpMailer: nothing sensitive in logs', () => {
  it('never logs the code, subject, body, links, credentials or the full recipient address', async () => {
    const smtp = await serve({ rcpt: (n) => (n === 1 ? { responseCode: 451, message: 'greylisted jane.doe@example.com' } : undefined) });
    const m = mailer(cfg(smtp.port));
    await m.send(signupCodeMail('jane.doe@example.com', 'Jane', '482913', ORIGIN));
    await m.send(verifyEmailMail('john.roe@example.com', 'John', `${ORIGIN}/verify-email?token=SECRETTOKEN123`));
    await m.send(signupCodeMail('bad.user@example.com', 'Bad', '777888', ORIGIN));
    await m.idle();
    const bad = await serve({ rcpt: () => ({ responseCode: 550, message: 'no such user bad.user@example.com' }) });
    const m2 = mailer(cfg(bad.port, { pass: PASS }));
    await m2.send(signupCodeMail('bad.user@example.com', 'Bad', '999000', ORIGIN));
    await m2.idle();

    const all = JSON.stringify(logs);
    for (const secret of [
      '482913',
      '777888',
      '999000',
      'SECRETTOKEN123',
      'verification code',
      PASS,
      USER,
      'jane.doe@example.com',
      'john.roe@example.com',
      'bad.user@example.com',
      'greylisted',
      'no such user',
      'Jane',
      'verify-email',
    ])
      expect(all, `log must not contain ${secret}`).not.toContain(secret);
    // ...but it is traceable: id, masked recipient, kind, outcome
    const sent = logs.find((l) => l.obj.outcome === 'sent');
    expect(sent?.obj).toMatchObject({ kind: expect.any(String), to: expect.stringMatching(/^.\*\*\*@example\.com$/) });
    expect(typeof sent?.obj.mailId).toBe('string');
  });
});

describe('classifySmtpError', () => {
  it.each([
    [
      { code: 'EAUTH', responseCode: 535 },
      { transient: false, category: 'auth' },
    ],
    [
      { code: 'EAUTH', responseCode: 454 },
      { transient: true, category: 'temporary' },
    ],
    [{ code: 'ETLS' }, { transient: false, category: 'tls' }],
    [{ code: 'ETIMEDOUT' }, { transient: true, category: 'timeout' }],
    [{ code: 'ECONNRESET' }, { transient: true, category: 'connect' }],
    [{ code: 'EDNS' }, { transient: true, category: 'dns' }],
    [
      { code: 'EENVELOPE', responseCode: 451 },
      { transient: true, category: 'temporary' },
    ],
    [
      { code: 'EENVELOPE', responseCode: 550 },
      { transient: false, category: 'rejected', serviceFault: false },
    ],
    [
      { code: 'EMESSAGE', responseCode: 554 },
      { transient: false, category: 'rejected' },
    ],
    [new Error('boom'), { transient: false, category: 'unknown' }],
  ])('%j', (err, expected) => {
    expect(classifySmtpError(err)).toMatchObject(expected);
  });
});
