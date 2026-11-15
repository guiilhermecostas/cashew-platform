import type { FastifyServerOptions } from 'fastify';
import type { Env } from '../config/env.js';
import { describeError, redactUrl } from './redact.js';

/**
 * Keys whose value must never reach a log line, at the top level and one level down (`{ body: { password } }`).
 * `code` is deliberately NOT here: it is the error code of an error object (`err.code`), and one-time codes are never passed to a logger.
 */
const SECRET_KEYS = [
  'password',
  'newPassword',
  'currentPassword',
  'passwordHash',
  'token',
  'secret',
  'secretKey',
  'publishableKey',
  'webhookSecret',
  'apiKey',
  'api_key',
  'otp',
  'totp',
  'totpCode',
  'emailCode',
  'address',
  'idempotency-key',
  'backupCode',
  'verificationCode',
  'cardNumber',
  'cvc',
  'iban',
  'accountNumber',
  'routingNumber',
  'authorization',
  'cookie',
  'set-cookie',
];

/**
 * Logger configuration shared by the server and the tests.
 *  - the request line keeps method, a redacted URL (query values removed), host and client IP: never headers, cookies or bodies;
 *  - errors are written through `describeError` (no connection strings, no e-mail addresses, shortened);
 *  - anything named like a credential is censored wherever a developer puts it.
 */
export function buildLoggerOptions(env: Env, stream?: { write: (chunk: string) => void }): NonNullable<FastifyServerOptions['logger']> {
  return {
    level: env.LOG_LEVEL,
    ...(stream ? { stream } : {}),
    serializers: {
      req: (req: { method?: string; url?: string; host?: string; ip?: string; socket?: { remotePort?: number } }) => ({
        method: req.method,
        url: redactUrl(req.url ?? ''),
        host: req.host,
        remoteAddress: req.ip,
        remotePort: req.socket?.remotePort,
      }),
      err: describeError as unknown as (e: Error) => { [key: string]: unknown; type: string; message: string; stack: string },
      e: describeError,
    },
    redact: {
      paths: [
        'req.headers.cookie',
        'req.headers.authorization',
        'req.headers["x-csrf-token"]',
        'req.headers["stripe-signature"]',
        'res.headers["set-cookie"]',
        ...SECRET_KEYS.flatMap((k) => (/^[a-z_][a-z0-9_]*$/i.test(k) ? [k, `*.${k}`] : [`["${k}"]`, `*["${k}"]`])),
      ],
      censor: '[redacted]',
    },
    ...(env.isProd || stream
      ? {}
      : { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } }),
  };
}
