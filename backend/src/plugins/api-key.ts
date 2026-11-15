import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Mode } from '@cashew/shared';
import type { Ctx } from '../lib/context.js';
import { AppError } from '../lib/errors.js';
import { sha256 } from '../lib/crypto.js';
import { accountBlocked } from '../lib/account-block.js';
import { clientKey } from '../lib/client-key.js';

export interface ApiKeyAuth {
  accountId: string;
  mode: Mode;
  keyId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the API-key plugin on /v1 requests; null everywhere else. Cookies are never consulted there. */
    apiKey: ApiKeyAuth | null;
  }
}

/** Exactly what `POST /api/developers/keys` issues: sk_test_ / sk_live_ + 32 random bytes in base64url (43 chars). */
const BEARER = /^Bearer (sk_(test|live)_[A-Za-z0-9_-]{43})$/;
const LAST_USED_THROTTLE_MS = 60_000;

/** One answer for every failure (missing, malformed, unknown, revoked, wrong mode): nothing to tell the cases apart. */
const invalidKey = () =>
  new AppError('invalid_api_key', 'Invalid API key.', 401, undefined, { 'www-authenticate': 'Bearer realm="cashew"' });

/** Secret keys must never travel in a URL (they end up in logs, history and referrers). */
function keyInUrl(req: FastifyRequest): boolean {
  const i = req.raw.url?.indexOf('?') ?? -1;
  if (i < 0) return false;
  const qs = req.raw.url!.slice(i + 1);
  let decoded = qs;
  try {
    decoded = decodeURIComponent(qs);
  } catch {
    /* keep the raw query */
  }
  return /sk_(test|live)_/i.test(qs) || /sk_(test|live)_/i.test(decoded);
}

/**
 * Machine authentication for /v1. Registers an onRequest hook on the calling (encapsulated) plugin that resolves
 * `Authorization: Bearer sk_…` to req.apiKey: sha256 lookup, not revoked, key mode = prefix mode, live keys need an approved KYC on EVERY request.
 * Failed attempts are rate limited per IP.
 */
export function registerApiKeyAuth(app: FastifyInstance, ctx: Ctx): void {
  const { db, env } = ctx;
  const failures = app.createRateLimit({
    max: env.isTest ? 30_000 : 30,
    timeWindow: '1 minute',
    keyGenerator: (req: FastifyRequest) => clientKey(req.ip),
  });

  const authenticate = async (req: FastifyRequest): Promise<ApiKeyAuth> => {
    if (keyInUrl(req)) throw invalidKey();
    const m = BEARER.exec(typeof req.headers.authorization === 'string' ? req.headers.authorization : '');
    if (!m) throw invalidKey();
    const [, secret, mode] = m as unknown as [string, string, Mode];
    const row = await db.one<{ id: string; account_id: string; mode: Mode; kyc_status: string; blocked_at: string | null }>(
      `SELECT k.id, k.account_id, k.mode, a.kyc_status, a.blocked_at
         FROM api_keys k JOIN accounts a ON a.id = k.account_id
        WHERE k.key_hash = ? AND k.revoked_at IS NULL`,
      sha256(secret),
    );
    if (!row || row.mode !== mode) throw invalidKey();
    // A blocked account's keys are still valid keys (the holder is told why), but no call is served, in either mode (ADR-0016). Only a CORRECT key gets here.
    if (row.blocked_at) throw accountBlocked();
    if (row.mode === 'live' && row.kyc_status !== 'approved')
      throw new AppError('kyc_required', 'Complete identity verification to use live mode.', 403);
    const now = Date.now();
    await db.run(
      'UPDATE api_keys SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)',
      new Date(now).toISOString(),
      row.id,
      new Date(now - LAST_USED_THROTTLE_MS).toISOString(),
    );
    return { accountId: row.account_id, mode: row.mode, keyId: row.id };
  };

  app.addHook('onRequest', async (req) => {
    req.apiKey = null;
    try {
      req.apiKey = await authenticate(req);
    } catch (e) {
      if (e instanceof AppError && e.code === 'invalid_api_key') {
        const r = await failures(req);
        if (!r.isAllowed && r.isExceeded)
          throw new AppError('rate_limited', 'Too many requests. Please wait a moment and try again.', 429, undefined, {
            'retry-after': String(r.ttlInSeconds),
          });
      }
      throw e;
    }
  });
}
