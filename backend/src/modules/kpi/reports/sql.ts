import type { Currency, KpiBucketSize, KpiReportQuery } from '@cashew/shared';
import type { Db, SqlParam } from '../../../db/client.js';

/**
 * Building blocks of the KPI report SQL. Everything that reaches a statement is either a bound parameter (`?`) or one of a few FIXED
 * strings chosen from an allow-list in this file (a bucket size, a dimension, a column): no client text is ever pasted into SQL.
 */
export interface Frag {
  sql: string;
  params: SqlParam[];
}
export const frag = (sql: string, ...params: SqlParam[]): Frag => ({ sql, params });
/** Joins fragments in order (the placeholders and the parameters stay in step). */
export const cat = (...parts: Array<Frag | null | undefined | false>): Frag => {
  const ok = parts.filter((p): p is Frag => !!p);
  return { sql: ok.map((p) => p.sql).join(' '), params: ok.flatMap((p) => p.params) };
};

/** The account, mode and currency of every statement, and the half-open time range [from, to) as ISO-8601 UTC strings (text compares chronologically). */
export interface Scope {
  accountId: string;
  mode: 'test' | 'live';
  currency: Currency;
}
export interface Range {
  from: string;
  to: string;
}
/** `col` is a fixed column name written in this module, never client input. */
export const scopeSql = (a: string, s: Scope, r: Range, createdCol = 'created_at'): Frag =>
  frag(
    `${a}account_id = ? AND ${a}mode = ? AND ${a}currency = ? AND ${a}${createdCol} >= ? AND ${a}${createdCol} < ?`,
    s.accountId,
    s.mode,
    s.currency,
    r.from,
    r.to,
  );

/** The filters a topic honours, in a form its SQL can apply. `table` = the alias of the payments table in that statement ('' or 'p.'). */
export interface Filters {
  method?: KpiReportQuery['method'];
  brand?: KpiReportQuery['brand'];
  status?: KpiReportQuery['status'];
  minAmount?: number | undefined;
  maxAmount?: number | undefined;
}
export const filtersOf = (q: KpiReportQuery): Filters => ({
  ...(q.method !== undefined ? { method: q.method } : {}),
  ...(q.brand !== undefined ? { brand: q.brand } : {}),
  ...(q.status !== undefined ? { status: q.status } : {}),
  ...(q.minAmount !== undefined ? { minAmount: q.minAmount } : {}),
  ...(q.maxAmount !== undefined ? { maxAmount: q.maxAmount } : {}),
});

/** "AND …" conditions on payments columns. Values are bound; the column names are fixed here. */
export function paymentFilters(f: Filters, a = ''): Frag {
  const parts: Frag[] = [];
  if (f.method) parts.push(frag(`AND ${a}method = ?`, f.method));
  if (f.brand === 'other') parts.push(frag(`AND ${a}card_brand IS NULL`));
  else if (f.brand) parts.push(frag(`AND ${a}card_brand = ?`, f.brand));
  if (f.status === 'approved') parts.push(frag(`AND ${a}status <> 'failed'`));
  else if (f.status === 'rejected') parts.push(frag(`AND ${a}status = 'failed'`));
  else if (f.status === 'refunded') parts.push(frag(`AND ${a}status = 'refunded'`));
  if (f.minAmount !== undefined) parts.push(frag(`AND ${a}amount >= ?`, f.minAmount));
  if (f.maxAmount !== undefined) parts.push(frag(`AND ${a}amount <= ?`, f.maxAmount));
  return cat(...parts);
}

// ── time zone ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
let knownZones: Set<string> | null = null;
/**
 * The zone to bucket by: the requested one when PostgreSQL knows it (its own tz database does the daylight-saving maths), otherwise UTC.
 * The list is read once per process. The name is always passed as a bound parameter, never pasted.
 */
export async function pgZone(db: Db, tz: string): Promise<string> {
  if (!knownZones) knownZones = new Set((await db.all<{ name: string }>('SELECT name FROM pg_timezone_names')).map((r) => r.name));
  return knownZones.has(tz) ? tz : 'UTC';
}

/** The viewer's local timestamp of a UTC text column: `col::timestamptz AT TIME ZONE ?` (one bound parameter: the zone). */
export const local = (col: string, tz: string): Frag => frag(`(${col})::timestamptz AT TIME ZONE ?`, tz);

const TRUNC: Record<KpiBucketSize, string> = { day: 'day', week: 'week', month: 'month' }; // week = Monday-first, like the rest of the KPI pages
/** "YYYY-MM-DD" of the first local day of the bucket that holds the row. */
export const bucketExpr = (col: string, tz: string, size: KpiBucketSize): Frag => {
  const l = local(col, tz);
  return frag(`to_char(date_trunc('${TRUNC[size]}', ${l.sql}), 'YYYY-MM-DD')`, ...l.params);
};
export const isoDow = (col: string, tz: string): Frag => {
  const l = local(col, tz);
  return frag(`EXTRACT(ISODOW FROM ${l.sql})::int`, ...l.params);
};
export const hourOf = (col: string, tz: string): Frag => {
  const l = local(col, tz);
  return frag(`EXTRACT(HOUR FROM ${l.sql})::int`, ...l.params);
};

/** Numbers come back from pg as strings for BIGINT / SUM: this is the one place they are turned into integers. */
export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
