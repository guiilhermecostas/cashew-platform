import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';
import { simpleParser, type ParsedMail } from 'mailparser';

/** A throw-away self-signed certificate for localhost, generated at test time (no key material is committed). */
export function makeTestCert(): { key: string; cert: string } {
  const dir = mkdtempSync(join(tmpdir(), 'cashew-smtp-'));
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost,IP:127.0.0.1',
        '-keyout',
        join(dir, 'k.pem'),
        '-out',
        join(dir, 'c.pem'),
      ],
      { stdio: 'ignore' },
    );
    return { key: readFileSync(join(dir, 'k.pem'), 'utf8'), cert: readFileSync(join(dir, 'c.pem'), 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface Captured {
  raw: string;
  parsed: ParsedMail;
  envelope: { from: string | false; to: string[] };
  authUser: string | null;
  tls: boolean;
}

export interface FakeSmtpOptions {
  /** Offer STARTTLS (default true). `false` simulates a server that cannot or will not encrypt. */
  starttls?: boolean;
  /** Implicit TLS (port 465 style). */
  secure?: boolean;
  user?: string;
  pass?: string;
  /** Called per RCPT TO (1-based count of calls); return an SMTP error (responseCode) to refuse it, or undefined to accept. */
  rcpt?: (call: number) => { responseCode: number; message: string } | undefined;
  cert: { key: string; cert: string };
  /** Fixed port (to bring a "provider" back on the same address). Default: a free one. */
  port?: number;
}

export interface FakeSmtp {
  port: number;
  messages: Captured[];
  /** Number of RCPT TO commands seen (accepted or not): equals the number of delivery attempts. */
  rcptCalls: () => number;
  authAttempts: () => number;
  close: () => Promise<void>;
}

/** A real SMTP server on 127.0.0.1 that captures whole messages so tests can assert on the real wire format. */
export async function startFakeSmtp(o: FakeSmtpOptions): Promise<FakeSmtp> {
  const messages: Captured[] = [];
  let rcptCalls = 0;
  let authAttempts = 0;
  const server = new SMTPServer({
    secure: o.secure ?? false,
    key: o.cert.key,
    cert: o.cert.cert,
    authOptional: !o.user,
    allowInsecureAuth: false,
    // A server that cannot encrypt answers 502 to STARTTLS (merely hiding it from EHLO would not stop nodemailer: requireTLS sends it anyway).
    disabledCommands: o.starttls === false && !o.secure ? ['STARTTLS'] : [],
    logger: false,
    onAuth(auth, _session, cb) {
      authAttempts++;
      if (auth.username === o.user && auth.password === o.pass) return cb(null, { user: auth.username });
      cb(Object.assign(new Error('Invalid credentials'), { responseCode: 535 }));
    },
    onRcptTo(addr, _session, cb) {
      rcptCalls++;
      const err = o.rcpt?.(rcptCalls);
      if (err) return cb(Object.assign(new Error(err.message), { responseCode: err.responseCode }));
      cb();
    },
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => {
        const raw = Buffer.concat(chunks);
        simpleParser(raw)
          .then((parsed) => {
            messages.push({
              raw: raw.toString('utf8'),
              parsed,
              envelope: {
                from: session.envelope.mailFrom ? session.envelope.mailFrom.address : false,
                to: session.envelope.rcptTo.map((r) => r.address),
              },
              authUser: session.user ? String(session.user) : null,
              tls: !!session.secure,
            });
            cb();
          })
          .catch(cb);
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(o.port ?? 0, '127.0.0.1', resolve));
  const port = (server.server.address() as AddressInfo).port;
  return {
    port,
    messages,
    rcptCalls: () => rcptCalls,
    authAttempts: () => authAttempts,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
