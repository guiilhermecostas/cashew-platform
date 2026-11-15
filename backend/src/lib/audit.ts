import { createHash, createHmac } from 'node:crypto';
import type { Db } from '../db/client.js';
import { processKeyring, type Keyring } from './keyring.js';

export interface AuditActor {
  accountId?: string | null;
  userId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

/** Serialises appends to the hash chain across all connections and instances (transaction-scoped: released at COMMIT / ROLLBACK). */
export const CHAIN_LOCK = 'cashew.audit_log.chain';
/** Chain versions: 1 = unkeyed sha256 (rows written before ADR-0023), 2 = HMAC-SHA256 under the `hmac/audit-chain` sub-key of the key id stored in the row. */
export const CHAIN_VERSION = 2;
const BATCH = 10_000;

/**
 * The address kept in the append-only trail: IPv4 to its /24, IPv6 to its /48 (ADR-0023). The trail cannot be erased later, so it never holds a full
 * address; enough remains to see "same network" patterns. (Sessions keep the full address, but only until they are purged a week after they end.)
 */
export function truncateIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/i.exec(ip);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0`;
  if (ip.includes(':')) {
    const groups = ip.split('::')[0]!.split(':').filter(Boolean);
    if (ip.startsWith('::') || groups.length === 0) return '::';
    return `${groups.slice(0, 3).join(':')}::`;
  }
  return null;
}

const FIELDS = (r: {
  ts: string;
  account_id: string | null;
  user_id: string | null;
  type: string;
  ip: string | null;
  user_agent: string | null;
  meta: string | null;
}) => [r.ts, r.account_id ?? '', r.user_id ?? '', r.type, r.ip ?? '', r.user_agent ?? '', r.meta ?? ''];

/** The hash of one row: sha256 for the old rows, HMAC-SHA256 under the chain sub-key for the new ones. */
export function chainHash(
  keys: Keyring,
  version: number,
  kid: string | null,
  prev: string,
  row: Parameters<typeof FIELDS>[0],
): string | null {
  const text = [prev, ...FIELDS(row)].join('|');
  if (version === 1) return createHash('sha256').update(text).digest('hex');
  if (version === 2 && kid && keys.has(kid))
    return createHmac('sha256', keys.sub('hmac', 'audit-chain', kid))
      .update(text)
      .digest('hex');
  return null; // a version or a key this build does not know: the row cannot be verified
}

export interface ChainReport {
  ok: boolean;
  brokenAt?: number;
  reason?: string;
  /** Rows examined and the last row reached (what a checkpoint or an anchor records). */
  checked: number;
  lastId: number | null;
  lastHash: string | null;
}

interface ChainRow {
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
  chain_v: number;
  kid: string | null;
}

/**
 * Append-only security/audit trail (the table also refuses UPDATE/DELETE and any row that does not continue the chain: see the migration). Each row stores
 * `hash = HMAC-SHA256(chain key, prev_hash | fields)`: the key never reaches the database, so somebody who can only write to the table (SQL injection,
 * leaked database credentials) cannot append a row that verifies, and deleting or editing a past row breaks the chain. Never log secrets, tokens,
 * passwords or full PII in `meta`.
 *
 * Concurrency: a row must be chained to the row written just before it, so appends are serialised with a transaction-scoped advisory lock and the
 * "last hash" is read AFTER taking it: two concurrent appends can never both chain to the same predecessor (no fork). When `record` runs inside a
 * transaction the append is deferred to the moment just before that transaction commits: the global lock is then the LAST lock the transaction takes
 * and is held only for the final insert, so it can never take part in a deadlock with row locks, and an audit entry exists if and only if the
 * transaction that caused it committed. The failure events of unauthenticated callers (failed sign-ins…) are chained like any other: they are forensic
 * evidence too, and the lock hold time is one INSERT; the volume is bounded by the rate limits.
 */
export class AuditService {
  private readonly keys: Keyring | undefined;
  constructor(
    private db: Db,
    keys?: Keyring,
  ) {
    this.keys = keys;
  }
  private get ring(): Keyring {
    return this.keys ?? processKeyring();
  }

  async record(type: string, actor: AuditActor = {}, meta: Record<string, unknown> | null = null): Promise<void> {
    const ts = new Date().toISOString();
    const metaJson = meta ? JSON.stringify(meta) : null;
    const ua = actor.userAgent?.slice(0, 200) ?? null;
    const ip = truncateIp(actor.ip);
    const append = async () => {
      await this.db.run('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', CHAIN_LOCK);
      const prev = (await this.db.one<{ hash: string }>('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1'))?.hash ?? 'genesis';
      const ring = this.ring;
      const row = { ts, account_id: actor.accountId ?? null, user_id: actor.userId ?? null, type, ip, user_agent: ua, meta: metaJson };
      const hash = chainHash(ring, CHAIN_VERSION, ring.activeKid, prev, row)!;
      await this.db.run(
        'INSERT INTO audit_log (ts, account_id, user_id, type, ip, user_agent, meta, prev_hash, hash, chain_v, kid) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        ts,
        row.account_id,
        row.user_id,
        type,
        ip,
        ua,
        metaJson,
        prev,
        hash,
        CHAIN_VERSION,
        ring.activeKid,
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

  /**
   * Walks the chain in keyset batches of 10 000 rows (memory stays flat however long the trail grows). `from` resumes after a row whose hash is known
   * (a checkpoint); without it the walk starts at the genesis. A chain version that goes DOWN is a break: once HMAC rows exist, an unkeyed row after
   * them can only have been forged.
   */
  async walk(from?: { id: number; hash: string; version?: number }, opts: { batch?: number } = {}): Promise<ChainReport> {
    const batch = opts.batch ?? BATCH;
    const ring = this.ring;
    let prev = from?.hash ?? 'genesis';
    let lastId = from?.id ?? 0;
    let version = from?.version ?? 0;
    let checked = 0;
    for (;;) {
      const rows = await this.db.all<ChainRow>(
        'SELECT id, ts, account_id, user_id, type, ip, user_agent, meta, prev_hash, hash, chain_v, kid FROM audit_log WHERE id > ? ORDER BY id ASC LIMIT ?',
        lastId,
        batch,
      );
      if (rows.length === 0) break;
      for (const r of rows) {
        const v = Number(r.chain_v);
        if (v < version) return { ok: false, brokenAt: r.id, reason: 'chain version went backwards', checked, lastId, lastHash: prev };
        const h = chainHash(ring, v, r.kid, prev, r);
        if (r.prev_hash !== prev)
          return { ok: false, brokenAt: r.id, reason: 'prev_hash does not continue the chain', checked, lastId, lastHash: prev };
        if (h === null) return { ok: false, brokenAt: r.id, reason: 'unknown chain version or key id', checked, lastId, lastHash: prev };
        if (r.hash !== h) return { ok: false, brokenAt: r.id, reason: 'hash mismatch', checked, lastId, lastHash: prev };
        prev = r.hash;
        lastId = Number(r.id);
        version = v;
        checked++;
      }
      if (rows.length < batch) break;
    }
    return { ok: true, checked, lastId: lastId || null, lastHash: lastId ? prev : null };
  }

  /** `{ ok: true }` or `{ ok: false, brokenAt }`: the whole trail from the genesis (see `walk` for the report with counts and the head). */
  async verifyChain(opts: { batch?: number } = {}): Promise<{ ok: boolean; brokenAt?: number }> {
    const r = await this.walk(undefined, opts);
    return r.ok ? { ok: true } : { ok: false, ...(r.brokenAt !== undefined ? { brokenAt: r.brokenAt } : {}) };
  }
}
