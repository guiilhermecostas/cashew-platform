import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { MBWAY_DEFAULT_EXPIRY_SECONDS } from '@cashew/shared';
import { GatewayError } from '../types.js';
import type { MbwayChargeCreated, MbwayChargeInput, MbwayGateway, MbwayLookup, MbwayWebhookTrigger } from './types.js';

/**
 * The payment partner behind MB WAY (ADR-0022). A small, typed HTTPS client:
 *  - ONE fixed host (a constant: it is never read from the database, the environment or a request), TLS verified, redirects refused;
 *  - every call has a timeout and a cap on the size of the answer, and every answer is validated before it is used;
 *  - the partner's own messages are NEVER forwarded or logged (they can echo parts of a request): errors carry a short code only;
 *  - the credentials are sent only as headers to that host and never appear in an error, a log line or a return value;
 *  - a POST is never retried (a second charge would ask the customer twice); lookups are idempotent GETs and are retried by the sweeper.
 */
export const EAGLEPAY_BASE_URL = 'https://api.eaglepagamentos.com.br';
const TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 256 * 1024;
/** A webhook older (or newer) than this is refused: replays are useless. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

export interface EaglepayCredentials {
  clientId: string;
  publicKey: string;
  secretKey: string;
}

export interface EaglepayOptions {
  /** Tests point the client at a local fake server. Production never sets it. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const CreateResponseSchema = z.object({
  id: z.string().min(1).max(100),
  vat: z.object({
    rate: z.number().min(0).max(1),
    baseAmount: z.number().int().optional(),
    amount: z.number().int().min(0),
    totalAmount: z.number().int().positive(),
  }),
  instructions: z.object({ expiresAt: z.string().optional() }).optional(),
});
const LookupResponseSchema = z.object({
  id: z.string().min(1).max(100).optional(),
  status: z.string().max(40),
  grossAmount: z.number().int().nullable().optional(),
});
const WebhookBodySchema = z.object({
  transactionId: z.string().min(1).max(100),
  enStatusTransaction: z.string().max(40).nullable().optional(),
  externalId: z.string().max(100).nullable().optional(),
});

const unavailable = (detail: string) => new GatewayError('unavailable', 'MB WAY is temporarily unavailable', `eaglepay:${detail}`);
const rejected = (detail: string) => new GatewayError('rejected', 'MB WAY could not process this request', `eaglepay:${detail}`);

/** HTTP status → how the platform treats it. 429 and 5xx are the partner's trouble (try later); other 4xx are about our request. */
const byStatus = (status: number): GatewayError =>
  status === 429 || status >= 500 ? unavailable(`http_${status}`) : rejected(`http_${status}`);

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw unavailable('response_too_large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export class EaglepayClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  constructor(
    private readonly creds: EaglepayCredentials,
    opts: EaglepayOptions = {},
  ) {
    this.base = opts.baseUrl ?? EAGLEPAY_BASE_URL;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, auth: 'public' | 'secret', schema: z.ZodType<T>, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      'x-client-id': this.creds.clientId,
      accept: 'application/json',
      ...(auth === 'public' ? { 'x-public-key': this.creds.publicKey } : { 'x-secret-key': this.creds.secretKey }),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    };
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers,
        redirect: 'error', // a redirect would carry the credentials somewhere else
        signal: AbortSignal.timeout(this.timeoutMs),
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      const name = (e as Error)?.name;
      throw unavailable(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network');
    }
    const text = await readCapped(res);
    if (!res.ok) throw byStatus(res.status);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw unavailable('bad_json');
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw unavailable('bad_shape');
    return parsed.data;
  }

  async createCharge(input: MbwayChargeInput): Promise<MbwayChargeCreated> {
    const description = input.description?.trim() || 'Payment';
    const r = await this.call('POST', '/api/v1/public/payment/transaction', 'public', CreateResponseSchema, {
      amount: input.amount,
      paymentMethod: 'mbway',
      currency: 'EUR',
      customer: {
        name: input.customer.name,
        ...(input.customer.email ? { email: input.customer.email } : {}),
        phone: input.customer.phone,
        externalRef: input.sessionId,
        document: { number: input.customer.taxId },
      },
      items: [{ title: description.slice(0, 120), unitPrice: input.amount, quantity: 1, tangible: false, externalRef: input.sessionId }],
      postbackUrl: input.postbackUrl,
    });
    // The partner must have understood the same base amount, and the customer must be asked for exactly base + VAT.
    if (r.vat.baseAmount !== undefined && r.vat.baseAmount !== input.amount) throw rejected('amount_mismatch');
    if (r.vat.totalAmount !== input.amount + r.vat.amount) throw rejected('total_mismatch');
    const expires = r.instructions?.expiresAt ? Date.parse(r.instructions.expiresAt) : NaN;
    return {
      providerRef: r.id,
      vatRateBps: Math.round(r.vat.rate * 10_000),
      vatAmount: r.vat.amount,
      totalAmount: r.vat.totalAmount,
      expiresAt: new Date(Number.isFinite(expires) ? expires : input.now.getTime() + MBWAY_DEFAULT_EXPIRY_SECONDS * 1000).toISOString(),
    };
  }

  async lookup(providerRef: string): Promise<MbwayLookup> {
    // `providerRef` came from the partner (or from our own row) and goes into a path: it must be a plain token.
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(providerRef)) throw rejected('bad_ref');
    const r = await this.call('GET', `/api/v1/public/payment/transaction/${providerRef}`, 'secret', LookupResponseSchema);
    if (r.id !== undefined && r.id !== providerRef) throw rejected('id_mismatch'); // an answer about another transaction is never used
    switch (r.status.toLowerCase()) {
      case 'completed':
      case 'paid':
        return { state: 'paid', grossAmount: r.grossAmount ?? null, transactionId: r.id ?? providerRef };
      case 'pending':
      case 'processing':
        return { state: 'awaiting' };
      case 'rejected':
        return { state: 'failed', failureCode: 'mbway_rejected' };
      case 'refunded':
        return { state: 'reversed', kind: 'refunded' };
      case 'chargeback':
        return { state: 'reversed', kind: 'chargeback' };
      default:
        return { state: 'unknown' };
    }
  }

  /** The cheapest authenticated call: proves the Client ID and the secret key belong together. Used when an administrator saves the credentials. */
  async verifyCredentials(): Promise<void> {
    await this.call('GET', '/api/v1/balance', 'secret', z.object({}).passthrough());
  }
}

/**
 * X-Eagle-Signature = "sha256=" + hex(HMAC-SHA256(secretKey, `${X-Eagle-Timestamp}.${raw body}`)), over the exact bytes received; the timestamp (Unix seconds)
 * must be within 5 minutes; compared in constant time. Any problem throws the same short error: callers never say why.
 */
export function verifyEagleSignature(
  rawBody: Buffer,
  headers: { signature?: string | undefined; timestamp?: string | undefined },
  secretKey: string,
  now: Date = new Date(),
): void {
  const { signature, timestamp } = headers;
  if (!signature || !timestamp || !/^\d{9,12}$/.test(timestamp)) throw rejected('webhook_headers');
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) throw rejected('webhook_stale');
  const expected = Buffer.from(`sha256=${createHmac('sha256', secretKey).update(timestamp).update('.').update(rawBody).digest('hex')}`);
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw rejected('webhook_signature');
}

export class EaglepayGateway implements MbwayGateway {
  readonly name = 'eaglepay' as const;
  readonly webhookConfigured = true;
  private readonly client: EaglepayClient;
  constructor(
    private readonly creds: EaglepayCredentials,
    opts: EaglepayOptions = {},
  ) {
    this.client = new EaglepayClient(creds, opts);
  }
  createCharge(input: MbwayChargeInput) {
    return this.client.createCharge(input);
  }
  lookup(providerRef: string) {
    return this.client.lookup(providerRef);
  }
  verifyWebhook(
    rawBody: Buffer,
    headers: { signature?: string | undefined; timestamp?: string | undefined },
    now?: Date,
  ): MbwayWebhookTrigger {
    verifyEagleSignature(rawBody, headers, this.creds.secretKey, now);
    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw rejected('webhook_body');
    }
    const b = WebhookBodySchema.safeParse(json);
    if (!b.success) throw rejected('webhook_body');
    return { transactionId: b.data.transactionId, rawStatus: b.data.enStatusTransaction ?? null, externalId: b.data.externalId ?? null };
  }
}
