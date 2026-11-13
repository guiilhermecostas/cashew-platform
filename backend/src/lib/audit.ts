import { createHash } from 'node:crypto';
import type { Db } from '../db/client.js';

export interface AuditActor {
  accountId?: string | null;
  userId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

/** Serialises appends to the hash chain across all connections and instances (transaction-scoped: released at COMMIT / ROLLBACK). */
const CHAIN_LOCK = 'cashew.audit_log.chain';

/**
 * Append-only security/audit trail (the table also refuses UPDATE/DELETE: see the migration). Each row stores `hash = sha256(prev_hash | fields)`,
 * so deleting or editing a past row breaks the chain (verify with `verifyChain`). Never log secrets, tokens, passwords or full PII in `meta`.
 *
 * Concurrency: a row must be chained to the row written just before it, so appends are serialised with a transaction-scoped advisory lock and
 * the "last hash" is read AFTER taking it: two concurrent appends can never both chain to the same predecessor (no fork).
 * When `record` runs inside a transaction the append is deferred to the moment just before that transaction commits: the global lock is then
 * the LAST lock the transaction takes and is held only for the final insert, so it can never take part in a deadlock with row locks, and an
 * audit entry exists if and only if the transaction that caused it committed.
 */
export class AuditService {
  constructor(private db: Db) {}

  async record(type: string, actor: AuditActor = {}, meta: Record<string, unknown> | null = null): Promise<void> {
    const ts = new Date().toISOString();
    const metaJson = meta ? JSON.stringify(meta) : null;
    const ua = actor.userAgent?.slice(0, 200) ?? null;
    const append = async () => {
      await this.db.run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', CHAIN_LOCK);
      const prev = (await this.db.one<{ hash: string }>('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1'))?.hash ?? 'genesis';
      const hash = createHash('sha256')
        .update([prev, ts, actor.accountId ?? '', actor.userId ?? '', type, actor.ip ?? '', ua ?? '', metaJson ?? ''].join('|'))
        .digest('hex');
      await this.db.run(
        'INSERT INTO audit_log (ts, account_id, user_id, type, ip, user_agent, meta, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?)',
        ts,
        actor.accountId ?? null,
        actor.userId ?? null,
        type,
        actor.ip ?? null,
        ua,
        metaJson,
        prev,
        hash,
      );
    };
    await this.db.beforeCommit(append);
  }

  recentForUser(userId: string, limit = 30) {
    return this.db.all<{ id: number; type: string; ts: string; ip: string | null; user_agent: string | null }>(
      'SELECT id, type, ts, ip, user_agent FROM audit_log WHERE user_id = ? ORDER BY id DESC LIMIT ?',
      userId,
      limit,
    );
  }

  async verifyChain(): Promise<{ ok: boolean; brokenAt?: number }> {
    let prev = 'genesis';
    for (const r of await this.db.all<{
      id: number;
      ts: string;
      account_id: string | null;
      user_id: string | null;
      type: string;
      ip: string | null;
      user_agent: string | null;
      meta: string | null;
      prev_hash: string;
      hash: string;
    }>('SELECT * FROM audit_log ORDER BY id ASC')) {
      const h = createHash('sha256')
        .update([prev, r.ts, r.account_id ?? '', r.user_id ?? '', r.type, r.ip ?? '', r.user_agent ?? '', r.meta ?? ''].join('|'))
        .digest('hex');
      if (r.prev_hash !== prev || r.hash !== h) return { ok: false, brokenAt: r.id };
      prev = r.hash;
    }
    return { ok: true };
  }
}
