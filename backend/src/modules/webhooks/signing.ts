import { createHmac, timingSafeEqual } from 'node:crypto';
import { WEBHOOK_LIMITS } from '@cashew/shared';

/**
 * Request signing. This file IS the specification the documentation describes:
 *
 *   signedPayload = "<t>.<rawBody>"                       t = unix time in seconds, rawBody = the exact bytes that are sent (UTF-8)
 *   v1            = hex( HMAC-SHA256( key = signingSecret as UTF-8, message = signedPayload ) )
 *   header        = "t=<t>,v1=<v1>[,v1=<v1 of the previous secret>]"
 *
 * Signing the timestamp together with the body lets receivers reject replays (a captured request cannot be re-sent later), and the
 * dot-joined form means the timestamp cannot be moved without invalidating the signature.
 */

export const computeSignature = (secret: string, timestamp: number, body: string | Buffer): string =>
  createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');

/** One `v1=` per ACTIVE secret (current first; during a rotation also the previous one), so receivers can switch secrets without downtime. */
export function buildSignatureHeader(secrets: readonly string[], timestamp: number, body: string | Buffer): string {
  return [`t=${timestamp}`, ...secrets.map((s) => `v1=${computeSignature(s, timestamp, body)}`)].join(',');
}

export interface ParsedSignature {
  timestamp: number;
  v1: string[];
}
/** Lenient on whitespace, strict on shape. Unknown schemes (`v2=`) are ignored so the format can grow. Returns null when unusable. */
export function parseSignatureHeader(header: string | undefined | null): ParsedSignature | null {
  if (!header || header.length > 1024) return null;
  let timestamp: number | null = null;
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq < 0) return null;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === 't') {
      if (!/^\d{1,12}$/.test(v) || timestamp !== null) return null;
      timestamp = Number(v);
    } else if (k === 'v1') {
      if (/^[0-9a-f]{64}$/i.test(v)) v1.push(v.toLowerCase());
    }
  }
  return timestamp === null || v1.length === 0 ? null : { timestamp, v1 };
}

export type VerifyResult = 'ok' | 'malformed' | 'stale' | 'mismatch';

/**
 * Reference verifier (what a receiver must do). Used by the tests and mirrored by the documentation's samples:
 * parse → reject stale timestamps → recompute over the RAW body → constant-time compare against every v1.
 */
export function verifySignature(
  header: string | undefined | null,
  secret: string,
  rawBody: string | Buffer,
  nowSeconds: number,
  toleranceSeconds: number = WEBHOOK_LIMITS.toleranceSeconds,
): VerifyResult {
  const p = parseSignatureHeader(header);
  if (!p) return 'malformed';
  if (Math.abs(nowSeconds - p.timestamp) > toleranceSeconds) return 'stale';
  const expected = Buffer.from(computeSignature(secret, p.timestamp, rawBody), 'hex');
  let ok = false;
  for (const candidate of p.v1) {
    const got = Buffer.from(candidate, 'hex');
    if (got.length === expected.length && timingSafeEqual(got, expected)) ok = true; // keep looping: no early exit
  }
  return ok ? 'ok' : 'mismatch';
}
