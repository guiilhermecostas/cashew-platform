import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { z } from 'zod';
import type { PixFailureCode } from '@cashew/shared';
import { GatewayError } from '../types.js';
import type { PixChargeCreated, PixChargeInput, PixGateway, PixLookup } from './types.js';

/**
 * The payment partner behind Pix (ADR-0032). A small, typed HTTPS client:
 *  - ONE fixed host (a constant: it is never read from the database, the environment or a request), TLS verified, redirects refused;
 *  - every call has a timeout and a cap on the size of the answer, and every answer is validated before it is used;
 *  - the partner's own messages are NEVER forwarded or logged (they can echo parts of a request): errors carry a short code only, and no error,
 *    log line or return value of this file carries the partner's name, the credentials or anything about the payer;
 *  - the credentials are sent only as headers to that host;
 *  - a POST is never retried (a second charge would be a second code); lookups are idempotent GETs and are retried by the sweeper.
 * This constant is the only place in the platform where the partner's host is written.
 */
export const PIX_PARTNER_BASE_URL = 'https://checkout.mangofy.com.br';
const TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_QR_IMAGE_CHARS = 200_000;
const MAX_COPY_PASTE_CHARS = 2_048;

export interface PixPartnerCredentials {
  /** The platform credential (`Authorization` header). */
  authorization: string;
  /** The store's code (`Store-Code` header). */
  storeCode: string;
}

export interface PixPartnerOptions {
  /** Tests point the client at a local fake server. Production never sets it. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const unavailable = (detail: string) => new GatewayError('unavailable', 'Pix is temporarily unavailable', `pix:${detail}`);
const rejected = (detail: string) => new GatewayError('rejected', 'Pix could not process this request', `pix:${detail}`);

/** HTTP status → how the platform treats it. Credentials / origin problems and the partner's own trouble are "try later" (nothing the customer can fix). */
function byStatus(status: number): GatewayError {
  if (status === 401 || status === 403 || status === 405) return unavailable('credentials_or_origin_not_accepted');
  if (status === 429 || status >= 500) return unavailable(`http_${status}`);
  return rejected(`http_${status}`);
}

/**
 * The NAMES of the fields a refused request complained about (`customer.document`, ...), nothing else: the partner's messages can echo what the payer typed,
 * so they are never read out, but a field name is a fixed word of the partner's own form. Only plain names are kept (letters, digits, `_ . -`), at most 6.
 * Understands the usual shapes: `{ errors: { field: [...] } }` and `{ errors: [{ field | path | param: 'name' }] }`.
 */
export function refusedFields(text: string): string[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }
  const errors = (json as { errors?: unknown } | null)?.errors;
  const names: unknown[] = Array.isArray(errors)
    ? errors.map((e) => {
        const o = (e ?? {}) as Record<string, unknown>;
        return o.field ?? o.path ?? o.param;
      })
    : errors && typeof errors === 'object'
      ? Object.keys(errors)
      : [];
  return names.filter((n): n is string => typeof n === 'string' && /^[A-Za-z0-9_.-]{1,60}$/.test(n)).slice(0, 6);
}

/** The optional extras of the payer: refusing them alone never fails a charge. */
const isOptionalCustomerField = (name: string): boolean => /^(customer\.)?(phone|mobile|ip)$/i.test(name);

/**
 * The payer's address as the partner can take it: a plain IPv4 (the `::ffff:` form some proxies hand over is unwrapped). An IPv6 address, or anything else,
 * is left out: it is an optional extra, and a format the partner does not read must not cost the sale.
 */
export function ipForPartner(ip: string | null | undefined): string | null {
  const v4 = (ip ?? '').trim().replace(/^::ffff:/i, '');
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v4);
  return m && m.slice(1).every((o) => Number(o) <= 255) ? v4 : null;
}

// ── what the partner answers (only what we use; anything else is ignored) ─────────────────────────────────────────────
const Token = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const CreateResponseSchema = z.object({
  payment_code: Token,
  payment_status: z.string().max(40).optional(),
  payment_amount: z.number().optional(),
  expires_at: z.string().max(40).nullable().optional(),
  pix: z.object({
    pix_qrcode_text: z
      .string()
      .min(1)
      .max(MAX_COPY_PASTE_CHARS)
      .regex(/^[\x20-\x7e]+$/),
    pix_qrcode_image: z.string().max(MAX_QR_IMAGE_CHARS).nullable().optional(),
    pix_expires_at: z.string().max(40).nullable().optional(),
  }),
});
/**
 * The partner answers a lookup as `{ "data": { ...the payment... } }` (seen in the field, not in its documentation); the bare shape is read too. The payment is
 * taken from `data` only when the top level carries no status of its own, and only when `data` is a plain object.
 */
export function answerOf(json: unknown): unknown {
  const o = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  const d = o?.data;
  return o && !('payment_status' in o) && d && typeof d === 'object' && !Array.isArray(d) ? d : json;
}
const LookupResponseSchema = z.object({
  payment_code: z.string().max(100).optional(),
  payment_status: z.string().max(40).nullable().optional(),
  payment_amount: z.number().nullable().optional(),
});

/** The QR code is shown in an <img>: only a raster image data URI is accepted, anything else is dropped (the copy-and-paste code still works). */
const safeQrImage = (v: string | null | undefined): string | null =>
  v && /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v) ? v : null;

/**
 * "2026-06-13 14:02:01" is Brazil's official time (Brasília, UTC-3, no daylight saving since 2019); an ISO string with a zone is taken as it is.
 * Returns an ISO instant, or null when it is not a date.
 */
export function partnerTime(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(v.trim());
  const ms = Date.parse(m ? `${m[1]}T${m[2]}-03:00` : v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * The partner's status word → what it means for a charge. Words we do not know change nothing (`unknown`: the charge is asked about again later), so a new
 * word at the partner can never book money. Exported for the tests.
 */
export function lookupOf(status: string | null | undefined, amount: number | null | undefined): PixLookup {
  switch ((status ?? '').trim().toLowerCase()) {
    case 'approved':
      // Money is only booked on an amount we understand: a non-integer amount is not trusted.
      return amount === null || amount === undefined
        ? { state: 'paid', paidAmount: null }
        : Number.isInteger(amount)
          ? { state: 'paid', paidAmount: amount }
          : { state: 'unknown' };
    case 'pending':
    case 'in_process':
    case 'in_review':
    case 'review_question':
      return { state: 'awaiting' };
    case 'refunded_requested':
      return { state: 'refund_requested' };
    case 'refunded':
      return { state: 'refunded' };
    case 'partial_refunded':
      return { state: 'partial_refund' };
    case 'refunded_error':
      return { state: 'refund_failed' };
    case 'charge_back_requested':
    case 'in_dispute':
    case 'charge_back':
      return { state: 'med' };
    case 'refused':
    case 'canceled':
    case 'canceled_antifraud':
      return { state: 'expired', reason: 'pix_canceled' satisfies PixFailureCode };
    case 'expired':
      return { state: 'expired', reason: 'pix_expired' satisfies PixFailureCode };
    default:
      return { state: 'unknown' }; // gateway_error, system_error, empty, or a word we do not know
  }
}

/**
 * Why an answer was "not understood", in words that carry nothing about the payer: the status word (letters and `_` only), whether the amount is a whole
 * number, and the NAMES of the answer's top-level fields. It goes to the log so a partner that speaks differently than its documentation can be seen.
 */
export function whyUnknown(text: string): string {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return 'not_json';
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return 'not_an_object';
  const outer = json as Record<string, unknown>;
  const inner = answerOf(json);
  const o = (inner && typeof inner === 'object' && !Array.isArray(inner) ? inner : outer) as Record<string, unknown>;
  const names = (x: Record<string, unknown>) =>
    Object.keys(x)
      .filter((k) => /^[a-z_]{1,30}$/.test(k))
      .slice(0, 14)
      .join(',');
  const word = typeof o.payment_status === 'string' ? o.payment_status.trim().toLowerCase() : null;
  const status = word === null ? 'none' : /^[a-z_]{1,40}$/.test(word) ? word : 'other';
  const a = o.payment_amount;
  const amount = a === undefined || a === null ? 'none' : typeof a !== 'number' ? typeof a : Number.isInteger(a) ? 'int' : 'fraction';
  return `status=${status} amount=${amount} keys=${names(outer)}${o !== outer ? ` data_keys=${names(o)}` : ''}`;
}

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

export class PixPartnerClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  constructor(
    private readonly creds: PixPartnerCredentials,
    opts: PixPartnerOptions = {},
  ) {
    this.base = opts.baseUrl ?? PIX_PARTNER_BASE_URL;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  }

  /** One HTTPS call. Returns the status and the (capped) text; network trouble and timeouts become `unavailable`. Never retries. */
  private async send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; text: string }> {
    const headers: Record<string, string> = {
      authorization: this.creds.authorization,
      'store-code': this.creds.storeCode,
      accept: 'application/json',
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
    return { status: res.status, text: await readCapped(res) };
  }

  private parse<T>(text: string, schema: z.ZodType<T>, pick: (json: unknown) => unknown = (j) => j): T {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw unavailable('bad_json');
    }
    const parsed = schema.safeParse(pick(json));
    if (!parsed.success) throw unavailable('bad_shape');
    return parsed.data;
  }

  async createCharge(input: PixChargeInput): Promise<PixChargeCreated> {
    const name = input.description?.trim().slice(0, 120) || 'Payment';
    const ip = ipForPartner(input.ip);
    const attempt = (sent: { phone: string | null; ip: string | null }) =>
      this.send('POST', '/api/v1/payment', {
        external_code: input.sessionId,
        payment_method: 'pix',
        payment_format: 'regular',
        installments: 1,
        payment_amount: input.amount,
        shipping_amount: 0,
        postback_url: input.postbackUrl,
        items: [{ code: input.sessionId, name, quantity: 1, price: input.amount, description: name, digital_flag: true }],
        customer: {
          email: input.customer.email,
          name: input.customer.name,
          document: input.customer.taxId,
          ...(sent.phone ? { phone: sent.phone } : {}),
          ...(sent.ip ? { ip: sent.ip } : {}),
        },
        pix: { expires_in_days: input.expiresInDays },
      });
    const refusedExtras = () =>
      status !== 200 && status !== 202 && byStatus(status).kind === 'rejected' && refusedFields(text).some(isOptionalCustomerField);
    // The phone and the address are extras for us, but the partner may insist on them (a store that integrated without them must not start failing). When it
    // refuses either, the charge goes again, each time with a different set (a refusal is never a charge, so asking again cannot double it, at most four requests):
    // 2. the gaps filled with the store's own number and the request's own address, 3. those two instead of what the payer gave (a format it did not read),
    // 4. neither (a partner that does not read them at all).
    const payerPhone = input.customer.phone;
    const phoneFallback = input.fallbackPhone ?? null;
    const ipFallback = ipForPartner(input.fallbackIp) ?? (input.ip && isIP(input.ip) === 6 ? input.ip : null);
    const plan = [
      { phone: payerPhone, ip },
      { phone: payerPhone ?? phoneFallback, ip: ip ?? ipFallback },
      { phone: phoneFallback, ip: ipFallback },
      { phone: null, ip: null },
    ];
    const tried: typeof plan = [];
    let status = 0;
    let text = '';
    for (const next of plan) {
      if (tried.length > 0 && !refusedExtras()) break;
      if (tried.some((t) => t.phone === next.phone && t.ip === next.ip)) continue;
      tried.push(next);
      ({ status, text } = await attempt(next));
    }
    if (status !== 200 && status !== 202) {
      const failure = byStatus(status);
      // A refusal says which fields it did not like (names only): the checkout marks those, and the log can tell what to fix.
      const fields = failure.kind === 'rejected' ? refusedFields(text) : [];
      throw fields.length > 0 ? rejected(`http_${status}:${fields.join(',')}`) : failure;
    }
    const r = this.parse(text, CreateResponseSchema);
    // A charge the partner did not create as waiting for the payer is not one we can hand to a customer.
    if (lookupOf(r.payment_status ?? 'pending', null).state !== 'awaiting') throw rejected('unexpected_status');
    // It must be the amount we asked for.
    if (r.payment_amount !== undefined && r.payment_amount !== input.amount) throw rejected('amount_mismatch');
    const expires =
      partnerTime(r.pix.pix_expires_at) ??
      partnerTime(r.expires_at) ??
      new Date(input.now.getTime() + input.expiresInDays * 86_400_000).toISOString();
    return {
      providerRef: r.payment_code,
      copyPaste: r.pix.pix_qrcode_text,
      qrImage: safeQrImage(r.pix.pix_qrcode_image),
      expiresAt: expires,
    };
  }

  async lookup(providerRef: string): Promise<PixLookup> {
    // `providerRef` came from the partner (or from our own row) and goes into a path: it must be a plain token.
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(providerRef)) throw rejected('bad_ref');
    const { status, text } = await this.send('GET', `/api/v1/payment/${providerRef}`);
    if (status === 404) return { state: 'unknown', why: 'http_404' };
    if (status !== 200) throw byStatus(status);
    const r = this.parse(text, LookupResponseSchema, answerOf);
    if (r.payment_code !== undefined && r.payment_code !== providerRef) throw rejected('id_mismatch'); // an answer about another payment is never used
    const look = lookupOf(r.payment_status, r.payment_amount);
    return look.state === 'unknown' ? { state: 'unknown', why: whyUnknown(text) } : look;
  }

  async refund(providerRef: string): Promise<'requested' | 'not_allowed'> {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(providerRef)) throw rejected('bad_ref');
    const { status } = await this.send('POST', `/api/v1/payment/refund/${providerRef}`);
    if (status === 200) return 'requested';
    if (status === 409) return 'not_allowed';
    throw byStatus(status);
  }

  /** `valid` = the partner accepted the credentials (it knows no such payment, which is the expected answer), `invalid` = it refused them, `unreachable` = no answer we can use. */
  async checkCredentials(): Promise<'valid' | 'invalid' | 'unreachable'> {
    try {
      // A payment that cannot exist: the answer tells whether the credentials are accepted. A charge is NEVER created to verify.
      const { status } = await this.send('GET', `/api/v1/payment/check-${randomBytes(12).toString('hex')}`);
      if (status === 404) return 'valid';
      if (status === 401 || status === 403) return 'invalid';
      return 'unreachable';
    } catch {
      return 'unreachable';
    }
  }
}

/** Checks a pair of credentials with the partner without creating anything. Used when an administrator saves them. */
export const checkPixCredentials = (creds: PixPartnerCredentials, options: PixPartnerOptions = {}) =>
  new PixPartnerClient(creds, options).checkCredentials();

export class PixPartnerGateway implements PixGateway {
  readonly name = 'pix' as const;
  private readonly client: PixPartnerClient;
  constructor(creds: PixPartnerCredentials, opts: PixPartnerOptions = {}) {
    this.client = new PixPartnerClient(creds, opts);
  }
  createCharge(input: PixChargeInput) {
    return this.client.createCharge(input);
  }
  lookup(providerRef: string) {
    return this.client.lookup(providerRef);
  }
  refund(providerRef: string) {
    return this.client.refund(providerRef);
  }
}
