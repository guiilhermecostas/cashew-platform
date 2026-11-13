import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';

/**
 * PostgreSQL access layer (node-postgres). ADR-0013 explains the design; the short version:
 *
 *  - `one` / `all` / `run` take `?` placeholders (converted to `$1…` by `toPositional`) and bind every value as a parameter:
 *    never interpolate user input into SQL.
 *  - `tx(fn)` runs `fn` on ONE dedicated connection inside BEGIN … COMMIT (ROLLBACK on error). Inside `fn`, every `db.one/all/run`
 *    of this Db is routed to that connection automatically (AsyncLocalStorage), so helper functions need no connection argument and
 *    cannot accidentally escape the transaction. A nested `tx` becomes a SAVEPOINT.
 *  - Only transaction-scoped state is ever used (BEGIN/COMMIT, SET LOCAL, FOR UPDATE, pg_advisory_xact_lock, unnamed statements),
 *    so the code works behind a transaction-mode pooler (Supabase Supavisor on port 6543, PgBouncer).
 *  - Money is integer minor units (BIGINT). int8/numeric come back as JS numbers; an unsafe integer fails loudly.
 */

export type SqlParam = string | number | boolean | null | Buffer;
type Row = Record<string, unknown>;

// ── type parsing ────────────────────────────────────────────────────────────────────────────────────────────────
const INT8 = 20;
const NUMERIC = 1700;
/** A number that came out of the database must be exactly representable: money never silently loses precision. */
export function safeNumber(text: string, what: string): number {
  const n = Number(text);
  const integerText = !/[.eE]/.test(text);
  if (!Number.isFinite(n) || (integerText && !Number.isSafeInteger(n))) throw new Error(`Unsafe ${what} value from the database: ${text}`);
  return n;
}
pg.types.setTypeParser(INT8, (s: string) => safeNumber(s, 'int8'));
pg.types.setTypeParser(NUMERIC, (s: string) => safeNumber(s, 'numeric'));

// ── placeholders: `?` → `$n` ────────────────────────────────────────────────────────────────────────────────────
const converted = new Map<string, string>();
/**
 * Converts `?` placeholders to `$1…`. Question marks inside string literals, quoted identifiers, comments and dollar-quoted bodies
 * are left alone. SQL that has no `?` (for example one written with `$1` directly) is returned unchanged.
 */
export function toPositional(sql: string): string {
  if (!sql.includes('?')) return sql;
  const cached = converted.get(sql);
  if (cached !== undefined) return cached;
  let out = '';
  let n = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    const two = sql.slice(i, i + 2);
    if (c === "'" || c === '"') {
      let j = i + 1;
      for (; j < sql.length; j++) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) j++;
          else break;
        }
      }
      out += sql.slice(i, j + 1);
      i = j + 1;
    } else if (two === '--') {
      const j = sql.indexOf('\n', i);
      const end = j < 0 ? sql.length : j;
      out += sql.slice(i, end);
      i = end;
    } else if (two === '/*') {
      const j = sql.indexOf('*/', i + 2);
      const end = j < 0 ? sql.length : j + 2;
      out += sql.slice(i, end);
      i = end;
    } else if (c === '$' && /^\$[A-Za-z_]*\$/.test(sql.slice(i))) {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i))![0];
      const j = sql.indexOf(tag, i + tag.length);
      const end = j < 0 ? sql.length : j + tag.length;
      out += sql.slice(i, end);
      i = end;
    } else if (c === '?') {
      out += `$${++n}`;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  if (converted.size > 2000) converted.clear();
  converted.set(sql, out);
  return out;
}

// ── connection settings ─────────────────────────────────────────────────────────────────────────────────────────
export interface DbOptions {
  /** postgres://user:password@host:port/database[?sslmode=…] */
  url: string;
  /** PEM of the CA that signed the server certificate (strict verification against a private CA). */
  caCert?: string | undefined;
  /** Maximum pooled connections of this process. */
  poolMax?: number | undefined;
  /** Server-side limit per statement while a transaction runs (also enforced for every statement by the role setting). */
  statementTimeoutMs?: number | undefined;
  /** Connections idle for this long are closed (0 = keep). */
  idleTimeoutMs?: number | undefined;
  /** Name shown in pg_stat_activity. */
  applicationName?: string | undefined;
}

export type SslMode = 'disable' | 'allow' | 'prefer' | 'require' | 'verify-ca' | 'verify-full' | 'no-verify';
export const sslModeOf = (url: string): SslMode | null => {
  try {
    return (new URL(url).searchParams.get('sslmode') as SslMode | null) ?? null;
  } catch {
    return null;
  }
};

/** TLS settings for node-postgres. Anything that asks for TLS verifies the certificate (never `rejectUnauthorized: false`). */
export function sslConfig(mode: SslMode | null, caCert?: string): pg.ConnectionConfig['ssl'] {
  if (!mode || mode === 'disable' || mode === 'allow' || mode === 'prefer') return false;
  if (mode === 'no-verify') return { rejectUnauthorized: false };
  const ca = caCert?.trim() ? caCert.replace(/\\n/g, '\n') : undefined;
  return { rejectUnauthorized: true, ...(ca ? { ca } : {}) };
}

/** Same URL without `sslmode` (we configure TLS ourselves so that no driver version can silently weaken it). */
const withoutSslParams = (url: string): string => {
  const u = new URL(url);
  for (const k of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'ssl']) u.searchParams.delete(k);
  return u.toString();
};

const RETRYABLE = new Set(['40P01', '40001']); // deadlock_detected, serialization_failure
const MAX_TX_ATTEMPTS = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** True for a PostgreSQL error with this SQLSTATE (23505 unique_violation, 23503 foreign_key_violation, …). */
export const isPgError = (e: unknown, code: string): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === code;
export const isUniqueViolation = (e: unknown): boolean => isPgError(e, '23505');

interface TxState {
  client: pg.PoolClient;
  active: boolean;
  savepoints: number;
  beforeCommit: (() => Promise<void>)[];
}

/** Typed, async wrapper over a node-postgres Pool. All values are bound as parameters. */
export class Db {
  readonly pool: pg.Pool;
  private readonly als = new AsyncLocalStorage<TxState>();
  private readonly statementTimeoutMs: number;
  private closed = false;

  constructor(opts: DbOptions) {
    this.statementTimeoutMs = opts.statementTimeoutMs ?? 15_000;
    this.pool = new pg.Pool({
      connectionString: withoutSslParams(opts.url),
      ssl: sslConfig(sslModeOf(opts.url), opts.caCert),
      max: opts.poolMax ?? 10,
      idleTimeoutMillis: opts.idleTimeoutMs ?? 30_000,
      connectionTimeoutMillis: 10_000,
      // Client-side last resort, a little above the server-side statement timeout (which is the real limit).
      query_timeout: this.statementTimeoutMs > 0 ? this.statementTimeoutMs + 5_000 : 0,
      application_name: opts.applicationName ?? 'cashew-api',
      allowExitOnIdle: false,
    });
    // An idle connection that the server or a pooler drops must not crash the process: the pool discards it.
    this.pool.on('error', () => undefined);
  }

  private exec(sql: string, params: SqlParam[]): Promise<pg.QueryResult> {
    if (this.closed) return Promise.reject(new Error('Database connection is closed'));
    const st = this.als.getStore();
    const text = toPositional(sql);
    return st?.active ? st.client.query(text, params) : this.pool.query(text, params);
  }

  /** First row, or undefined. Also use it for `INSERT … RETURNING`. */
  async one<T = Row>(sql: string, ...params: SqlParam[]): Promise<T | undefined> {
    return (await this.exec(sql, params)).rows[0] as T | undefined;
  }
  async all<T = Row>(sql: string, ...params: SqlParam[]): Promise<T[]> {
    return (await this.exec(sql, params)).rows as T[];
  }
  /** `changes` = rows inserted / updated / deleted (the number the conditional-UPDATE race guards rely on). */
  async run(sql: string, ...params: SqlParam[]): Promise<{ changes: number }> {
    const r = await this.exec(sql, params);
    return { changes: r.rowCount ?? 0 };
  }
  /** Several statements without parameters in one round trip (DDL, migrations). Not for user input. */
  async script(sql: string): Promise<void> {
    if (this.closed) throw new Error('Database connection is closed');
    const st = this.als.getStore();
    await (st?.active ? st.client : this.pool).query(sql);
  }

  /** True while the calling code runs inside `tx`. */
  get inTx(): boolean {
    return this.als.getStore()?.active === true;
  }

  /**
   * Runs `fn` atomically on one connection (READ COMMITTED). Critical sections that must not interleave take an explicit lock first
   * (`SELECT … FOR UPDATE`, `pg_advisory_xact_lock`): see ADR-0013. Called inside another `tx`, it becomes a SAVEPOINT.
   *
   * A deadlock or serialization failure re-runs the whole body (at most 3 attempts) — so a body must only touch the database.
   */
  async tx<T>(fn: () => Promise<T>, opts: { retry?: boolean } = {}): Promise<T> {
    const outer = this.als.getStore();
    if (outer?.active) return this.savepoint(outer, fn);
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.runTx(fn);
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (opts.retry === false || attempt >= MAX_TX_ATTEMPTS || !code || !RETRYABLE.has(code)) throw e;
        await sleep(20 * attempt + Math.floor(Math.random() * 30));
      }
    }
  }

  /** Runs `fn` right before the outermost COMMIT (immediately when there is no transaction). Skipped when the transaction rolls back. */
  async beforeCommit(fn: () => Promise<void>): Promise<void> {
    const st = this.als.getStore();
    if (st?.active) st.beforeCommit.push(fn);
    else await this.tx(fn);
  }

  private async runTx<T>(fn: () => Promise<T>): Promise<T> {
    if (this.closed) throw new Error('Database connection is closed');
    const client = await this.pool.connect();
    const st: TxState = { client, active: true, savepoints: 0, beforeCommit: [] };
    let broken = false;
    try {
      // One round trip: open the transaction and bound every statement of it (SET LOCAL ends with the transaction).
      await client.query(`BEGIN; SET LOCAL statement_timeout = ${Math.trunc(this.statementTimeoutMs)}`);
      const result = await this.als.run(st, async () => {
        const r = await fn();
        // Deferred writes (the audit chain) run last, so the locks they take are held for the shortest time and always come last.
        for (let i = 0; i < st.beforeCommit.length; i++) await st.beforeCommit[i]!();
        return r;
      });
      await client.query('COMMIT');
      return result;
    } catch (e) {
      try {
        await client.query('ROLLBACK');
      } catch {
        broken = true; // connection unusable: do not give it back to the pool
      }
      throw e;
    } finally {
      st.active = false;
      client.release(broken ? new Error('discard') : undefined);
    }
  }

  private async savepoint<T>(st: TxState, fn: () => Promise<T>): Promise<T> {
    const name = `sp_${++st.savepoints}`;
    const hooks = st.beforeCommit.length;
    await st.client.query(`SAVEPOINT ${name}`);
    try {
      const r = await fn();
      await st.client.query(`RELEASE SAVEPOINT ${name}`);
      return r;
    } catch (e) {
      st.beforeCommit.length = hooks;
      await st.client.query(`ROLLBACK TO SAVEPOINT ${name}`);
      throw e;
    }
  }

  /** Cheap liveness check for health endpoints. */
  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.pool.end();
  }
}
