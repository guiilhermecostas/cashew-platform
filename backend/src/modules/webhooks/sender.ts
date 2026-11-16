import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { WEBHOOK_LIMITS, type WebhookErrorCode } from '@cashew/shared';
import type { Env } from '../../config/env.js';
import { MAX_RESPONSE_READ_BYTES, summariseResponse, type StoredResponse } from './response.js';
import { policyFor, resolveTarget, TargetError, type Resolver, type UrlPolicy } from './ssrf.js';

export interface WebhookSendRequest {
  url: string;
  headers: Record<string, string>;
  /** Exact bytes that are signed and sent. */
  body: string;
  /** Who the request is for (the owning account): name-resolution limits are applied per scope. */
  scope?: string;
}
/** What happened on the wire. `status` is whatever the server answered (any status, redirects included); `error` only for failures without an answer. */
export interface WebhookSendResult {
  status: number | null;
  error?: Exclude<WebhookErrorCode, 'http_error' | 'redirect_not_followed' | 'payload_too_large' | 'endpoint_disabled'>;
  durationMs: number;
  /** What the server answered (cleaned and cut: see response.ts). Absent when it did not answer at all. */
  response?: StoredResponse;
}

/** The only place that touches the network. The app context holds one; tests inject a fake and never leave the process. */
export interface WebhookSender {
  send(req: WebhookSendRequest): Promise<WebhookSendResult>;
}

export interface HttpSenderOptions {
  policy: UrlPolicy;
  timeoutMs: number;
  /** Bytes of the response body that are read before the connection is dropped. What is kept of them is decided in response.ts. */
  maxResponseBytes?: number;
  /** Tests only: replaces DNS. */
  resolver?: Resolver;
}

/**
 * Real sender. Egress rules (docs/webhooks.md, docs/security.md):
 *  - the URL is re-validated and the name resolved HERE, right before sending; every resolved address must be public;
 *  - the connection goes to that validated IP (no second DNS lookup, so DNS rebinding cannot swap the target), while SNI, the
 *    certificate check and the Host header keep using the original hostname; TLS >= 1.2, certificates always verified;
 *  - redirects are never followed (Node does not, and a 3xx is reported as a failure);
 *  - one connection per request (no pooling), one overall deadline covering DNS + connect + response;
 *  - at most `maxResponseBytes` of the response are read; the first part of a TEXT answer is kept for the merchant's log (response.ts), the rest is dropped.
 */
export class HttpWebhookSender implements WebhookSender {
  constructor(private readonly opts: HttpSenderOptions) {}

  async send(req: WebhookSendRequest): Promise<WebhookSendResult> {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const { timeoutMs } = this.opts;
    const cap = this.opts.maxResponseBytes ?? MAX_RESPONSE_READ_BYTES;

    return new Promise<WebhookSendResult>((resolve) => {
      let settled = false;
      let request: http.ClientRequest | null = null;
      const finish = (r: Omit<WebhookSendResult, 'durationMs'>) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        request?.destroy();
        resolve({ ...r, durationMs: elapsed() });
      };
      const timer = setTimeout(() => finish({ status: null, error: 'timeout' }), timeoutMs);

      resolveTarget(req.url, this.opts.policy, this.opts.resolver, req.scope)
        .then((t) => {
          if (settled) return;
          const secure = t.secure;
          let tlsUp = false;
          const mod = secure ? https : http;
          request = mod.request({
            host: t.address,
            port: t.port,
            method: 'POST',
            path: `${t.url.pathname}${t.url.search}`,
            agent: false,
            headers: { ...req.headers, Host: t.url.host, 'Content-Length': String(Buffer.byteLength(req.body)) },
            ...(secure
              ? { servername: isIP(t.hostname) ? undefined : t.hostname, rejectUnauthorized: true, minVersion: 'TLSv1.2' as const }
              : {}),
          });
          request.on('socket', (s) => {
            if (secure) s.once('secureConnect', () => (tlsUp = true));
          });
          request.on('response', (res) => {
            const status = res.statusCode ?? 0;
            const chunks: Buffer[] = [];
            let got = 0;
            const done = (moreExists: boolean) =>
              finish({ status, response: summariseResponse(res.headers, Buffer.concat(chunks).subarray(0, cap), moreExists) });
            res.on('data', (c: Buffer) => {
              if (got < cap) chunks.push(c.subarray(0, cap - got));
              got += c.length;
              if (got >= cap) done(got > cap);
            });
            res.on('end', () => done(false));
            res.on('error', () => done(false));
          });
          request.on('error', (e: NodeJS.ErrnoException) => {
            const code = e.code ?? '';
            if (code === 'ETIMEDOUT') return finish({ status: null, error: 'timeout' });
            if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return finish({ status: null, error: 'dns_failed' });
            const tlsCode = /^(ERR_SSL|ERR_TLS|CERT_|DEPTH_ZERO|UNABLE_TO_|SELF_SIGNED|HOSTNAME_MISMATCH|ERR_OSSL)/.test(code);
            if (tlsCode || (secure && !tlsUp && code !== 'ECONNREFUSED' && code !== 'EHOSTUNREACH' && code !== 'ENETUNREACH'))
              return finish({ status: null, error: 'tls_error' });
            finish({ status: null, error: 'connection_failed' });
          });
          request.end(req.body);
        })
        .catch((e: unknown) => {
          const code = e instanceof TargetError ? e.code : 'invalid_url';
          finish({ status: null, error: code });
        });
    });
  }
}

export const createWebhookSender = (env: Pick<Env, 'WEBHOOK_ALLOW_PRIVATE_TARGETS' | 'isProd'>): WebhookSender =>
  new HttpWebhookSender({ policy: policyFor(env), timeoutMs: WEBHOOK_LIMITS.requestTimeoutSeconds * 1000 });
