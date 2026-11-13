import type { Db } from '../../db/client.js';
import { sha256 } from '../../lib/crypto.js';
import { IDEMPOTENCY_TTL_MS } from './service.js';

/** 1–64 URL-safe characters. */
export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** JSON with object keys sorted, so the same logical body always hashes the same. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

/** The mode is part of the hash: the same key + body sent with a test key and with a live key are different requests (never a cross-mode replay). */
export const requestHash = (mode: string, method: string, path: string, body: unknown) =>
  sha256(`${mode}|${method}|${path}|${canonicalJson(body)}`);

export type IdempotencyStart =
  { kind: 'new' } | { kind: 'replay'; status: number; json: string } | { kind: 'conflict'; inProgress: boolean };

/**
 * Same key + same request → the first response again; same key + different request → conflict. The key is reserved BEFORE the work
 * starts (status_code 0), so two concurrent requests with one key cannot both create a payment. Entries live 24 hours.
 */
export class IdempotencyStore {
  constructor(private db: Db) {}

  /**
   * Reserves the key with INSERT … ON CONFLICT DO NOTHING: of two concurrent first requests exactly one inserts; the other waits for that
   * insert to commit and then reads the reservation (status_code 0 → "in progress"). Expired entries are removed first.
   */
  async start(accountId: string, key: string, hash: string, now = new Date()): Promise<IdempotencyStart> {
    return this.db.tx(async () => {
      await this.db.run(
        'DELETE FROM idempotency_keys WHERE account_id = ? AND key = ? AND created_at < ?',
        accountId,
        key,
        new Date(now.getTime() - IDEMPOTENCY_TTL_MS).toISOString(),
      );
      const inserted = await this.db.run(
        "INSERT INTO idempotency_keys (account_id, key, request_hash, status_code, response_json, created_at) VALUES (?,?,?,0,'',?) ON CONFLICT (account_id, key) DO NOTHING",
        accountId,
        key,
        hash,
        now.toISOString(),
      );
      if (inserted.changes === 1) return { kind: 'new' } as const;
      const row = await this.db.one<{ request_hash: string; status_code: number; response_json: string }>(
        'SELECT request_hash, status_code, response_json FROM idempotency_keys WHERE account_id = ? AND key = ?',
        accountId,
        key,
      );
      if (!row) return { kind: 'conflict', inProgress: true } as const; // released in the meantime: the client simply retries
      if (row.request_hash !== hash) return { kind: 'conflict', inProgress: false } as const;
      if (Number(row.status_code) === 0) return { kind: 'conflict', inProgress: true } as const;
      return { kind: 'replay', status: Number(row.status_code), json: row.response_json } as const;
    });
  }

  async finish(accountId: string, key: string, status: number, json: string): Promise<void> {
    await this.db.run(
      'UPDATE idempotency_keys SET status_code = ?, response_json = ? WHERE account_id = ? AND key = ?',
      status,
      json,
      accountId,
      key,
    );
  }

  /** The request failed before producing a result: free the key so the client can retry. */
  async release(accountId: string, key: string): Promise<void> {
    await this.db.run('DELETE FROM idempotency_keys WHERE account_id = ? AND key = ? AND status_code = 0', accountId, key);
  }
}
