import {
  KPI_MIN_CUSTOMER_PAYMENTS,
  KPI_REFUND_BAND_HOURS,
  KPI_TICKET_EDGES,
  type KpiBucketSize,
  type KpiDeclineReason,
} from '@cashew/shared';
import type { Db } from '../../../db/client.js';
import { AppError } from '../../../lib/errors.js';
import { declineReason } from '../reasons.js';
import {
  bucketExpr,
  cat,
  frag,
  hourOf,
  isoDow,
  num,
  paymentFilters,
  scopeSql,
  type Filters,
  type Frag,
  type Range,
  type Scope,
} from './sql.js';

/**
 * Every statement of the KPI reports. Each one is scoped by account AND mode AND currency AND a created_at range (the account always comes
 * from the session), is fully parameterised, and does its aggregation in the database: only a handful of rows per bucket / key come back.
 * "Approved" = status <> 'failed' (succeeded, or refunded later); "rejected" = failed. Timestamps are ISO-8601 UTC text: range comparison on
 * the column is chronological and uses idx_payments_acct; bucketing converts to the viewer's zone in SQL.
 */
const run = <T>(db: Db, f: Frag) => db.all<T>(f.sql, ...f.params);

export interface SalesAgg {
  gross: number;
  fees: number;
  approved: number;
  rejected: number;
}
export const zeroSales = (): SalesAgg => ({ gross: 0, fees: 0, approved: 0, rejected: 0 });
const salesOf = (r: { gross: unknown; fees: unknown; approved: unknown; rejected: unknown }): SalesAgg => ({
  gross: num(r.gross),
  fees: num(r.fees),
  approved: num(r.approved),
  rejected: num(r.rejected),
});
const SALES_COLS = `COALESCE(SUM(CASE WHEN status <> 'failed' THEN amount END), 0) AS gross,
       COALESCE(SUM(CASE WHEN status <> 'failed' THEN fee END), 0) AS fees,
       COUNT(CASE WHEN status <> 'failed' THEN 1 END) AS approved,
       COUNT(CASE WHEN status = 'failed' THEN 1 END) AS rejected`;
const noStatus = (f: Filters): Filters => {
  const { status: _status, ...rest } = f;
  return rest;
};

/** Payments per bucket (the series every payment-based report is built on). */
export async function paymentSeries(
  db: Db,
  s: Scope,
  r: Range,
  f: Filters,
  tz: string,
  size: KpiBucketSize,
): Promise<Map<string, SalesAgg>> {
  const rows = await run<{ d: string }>(
    db,
    cat(
      frag('SELECT'),
      bucketExpr('created_at', tz, size),
      frag(`AS d, ${SALES_COLS} FROM payments WHERE`),
      scopeSql('', s, r),
      paymentFilters(f),
      frag('GROUP BY 1'),
    ),
  );
  return new Map(rows.map((x) => [x.d, salesOf(x as never)]));
}

export type ScanPart = 'series' | 'method' | 'brand' | 'dist' | 'band';
export interface PaymentsScan {
  series: Map<string, SalesAgg>;
  byMethod: Map<string, SalesAgg>;
  byBrand: Map<string, SalesAgg>;
  bands: Array<{ count: number; gross: number }>;
  weekdays: Array<{ weekday: number; gross: number; approved: number }>;
  hours: Array<{ hour: number; gross: number; approved: number }>;
}
const SETS: Record<ScanPart, string> = { series: '(bucket)', method: '(method)', brand: '(brand)', dist: '(wd, hr)', band: '(band)' };
/**
 * ONE pass over the payments of a range for everything a payment-based report needs: the series, the split by method and by card brand, the
 * weekday x hour distribution and the amount bands. The viewer's local time is computed once per row (the expensive part) and PostgreSQL
 * aggregates each requested grouping set from it (GROUPING SETS), instead of one scan per question.
 */
export async function paymentsScan(
  db: Db,
  s: Scope,
  r: Range,
  f: Filters,
  tz: string,
  size: KpiBucketSize,
  parts: readonly ScanPart[],
): Promise<PaymentsScan> {
  const sets = parts.map((p) => SETS[p]).join(', '); // fixed strings from the table above
  // GROUPING(x) is only valid for a column that is in one of the sets: a part that was not asked for is simply "not grouped" (1)
  // the same for the selected columns: one that is in no grouping set is not selectable, so it reads as NULL
  const col = (part: ScanPart, c: string) => (parts.includes(part) ? c : `NULL AS ${c}`);
  const flag = (part: ScanPart, col: string, as: string) => (parts.includes(part) ? `GROUPING(${col}) AS ${as}` : `1 AS ${as}`);
  const lt = frag('(created_at)::timestamptz AT TIME ZONE ?', tz);
  const rows = await run<Record<string, unknown>>(
    db,
    cat(
      frag("WITH r AS (SELECT amount, fee, status <> 'failed' AS ok, method, card_brand, "),
      lt,
      frag('AS lt FROM payments WHERE'),
      scopeSql('', s, r),
      paymentFilters(f),
      frag(
        `), k AS (
           SELECT ok, amount, fee, method, COALESCE(card_brand, 'other') AS brand,
                  to_char(date_trunc('${size}', lt), 'YYYY-MM-DD') AS bucket,
                  CASE WHEN ok THEN EXTRACT(ISODOW FROM lt)::int END AS wd,
                  CASE WHEN ok THEN EXTRACT(HOUR FROM lt)::int END AS hr,
                  CASE WHEN ok THEN CASE ${ticketCase} ELSE ${KPI_TICKET_EDGES.length - 1} END END AS band
             FROM r)
         SELECT ${col('series', 'bucket')}, ${col('method', 'method')}, ${col('brand', 'brand')}, ${col('dist', 'wd')}, ${col('dist', 'hr')}, ${col('band', 'band')},
                ${flag('series', 'bucket', 'gb')}, ${flag('method', 'method', 'gm')}, ${flag('brand', 'brand', 'gbr')}, ${flag('dist', 'wd', 'gwd')}, ${flag('band', 'band', 'gband')},
                COALESCE(SUM(CASE WHEN ok THEN amount END), 0) AS gross,
                COALESCE(SUM(CASE WHEN ok THEN fee END), 0) AS fees,
                COUNT(CASE WHEN ok THEN 1 END) AS approved,
                COUNT(CASE WHEN NOT ok THEN 1 END) AS rejected
           FROM k GROUP BY GROUPING SETS (${sets})`,
      ),
    ),
  );
  const out: PaymentsScan = {
    series: new Map(),
    byMethod: new Map(),
    byBrand: new Map(),
    bands: KPI_TICKET_EDGES.map(() => ({ count: 0, gross: 0 })),
    weekdays: Array.from({ length: 7 }, (_, weekday) => ({ weekday, gross: 0, approved: 0 })),
    hours: Array.from({ length: 24 }, (_, hour) => ({ hour, gross: 0, approved: 0 })),
  };
  for (const x of rows) {
    const agg = salesOf(x as never);
    if (Number(x.gb) === 0) out.series.set(String(x.bucket), agg);
    else if (Number(x.gm) === 0) out.byMethod.set(String(x.method), agg);
    else if (Number(x.gbr) === 0) out.byBrand.set(String(x.brand), agg);
    else if (Number(x.gwd) === 0) {
      if (x.wd === null || x.hr === null) continue; // rejected payments are not part of the distribution
      const wd = out.weekdays[Number(x.wd) - 1]; // ISO: 1 = Monday … 7 = Sunday
      const h = out.hours[Number(x.hr)];
      if (wd) {
        wd.gross += agg.gross;
        wd.approved += agg.approved;
      }
      if (h) {
        h.gross += agg.gross;
        h.approved += agg.approved;
      }
    } else if (Number(x.gband) === 0 && x.band !== null) out.bands[Number(x.band)] = { count: agg.approved, gross: agg.gross };
  }
  return out;
}
export const bandsOf = (counts: Array<{ count: number; gross: number }>) =>
  KPI_TICKET_EDGES.map((from, i) => ({
    from,
    to: i + 1 < KPI_TICKET_EDGES.length ? KPI_TICKET_EDGES[i + 1]! : null,
    count: counts[i]?.count ?? 0,
    gross: counts[i]?.gross ?? 0,
  }));

/** Gross volume of the approved payments of a range (no time zone, no grouping: the cheapest question). */
export async function approvedGross(db: Db, s: Scope, r: Range, f: Filters): Promise<number> {
  const x = (
    await run<{ g: number }>(
      db,
      cat(
        frag('SELECT COALESCE(SUM(amount), 0) AS g FROM payments WHERE'),
        scopeSql('', s, r),
        frag("AND status <> 'failed'"),
        paymentFilters(noStatus(f)),
      ),
    )
  )[0];
  return num(x?.g);
}

const DIM_KEY = { method: 'method', brand: "COALESCE(card_brand, 'other')" } as const;
/** Payments by method or by card brand. */
export async function paymentsBy(db: Db, s: Scope, r: Range, f: Filters, dim: keyof typeof DIM_KEY): Promise<Map<string, SalesAgg>> {
  const rows = await run<{ k: string }>(
    db,
    cat(frag(`SELECT ${DIM_KEY[dim]} AS k, ${SALES_COLS} FROM payments WHERE`), scopeSql('', s, r), paymentFilters(f), frag('GROUP BY 1')),
  );
  return new Map(rows.map((x) => [x.k, salesOf(x as never)]));
}

const ticketCase = KPI_TICKET_EDGES.slice(1)
  .map((edge, i) => `WHEN amount < ${edge} THEN ${i}`)
  .join(' '); // fixed constants, never client input
/** Approved payments by amount band. */
export async function ticketBands(db: Db, s: Scope, r: Range, f: Filters) {
  const rows = await run<{ band: number; n: number; gross: number }>(
    db,
    cat(
      frag(
        `SELECT CASE ${ticketCase} ELSE ${KPI_TICKET_EDGES.length - 1} END AS band, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS gross FROM payments WHERE`,
      ),
      scopeSql('', s, r),
      frag("AND status <> 'failed'"),
      paymentFilters(f),
      frag('GROUP BY 1'),
    ),
  );
  const by = new Map(rows.map((x) => [Number(x.band), x]));
  return KPI_TICKET_EDGES.map((from, i) => ({
    from,
    to: i + 1 < KPI_TICKET_EDGES.length ? KPI_TICKET_EDGES[i + 1]! : null,
    count: num(by.get(i)?.n),
    gross: num(by.get(i)?.gross),
  }));
}

/** Approved payments by weekday (Monday = 0) and by hour of the local day. */
export async function weekdayHour(db: Db, s: Scope, r: Range, f: Filters, tz: string) {
  const rows = await run<{ wd: number; h: number; n: number; gross: number }>(
    db,
    cat(
      frag('SELECT'),
      isoDow('created_at', tz),
      frag('AS wd,'),
      hourOf('created_at', tz),
      frag('AS h, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS gross FROM payments WHERE'),
      scopeSql('', s, r),
      frag("AND status <> 'failed'"),
      paymentFilters(f),
      frag('GROUP BY 1, 2'),
    ),
  );
  const weekdays = Array.from({ length: 7 }, (_, weekday) => ({ weekday, gross: 0, approved: 0 }));
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, gross: 0, approved: 0 }));
  for (const x of rows) {
    const wd = weekdays[Number(x.wd) - 1]; // ISO: 1 = Monday … 7 = Sunday
    const h = hours[Number(x.h)];
    if (wd) {
      wd.gross += num(x.gross);
      wd.approved += num(x.n);
    }
    if (h) {
      h.gross += num(x.gross);
      h.approved += num(x.n);
    }
  }
  return { weekdays, hours };
}

/** Rejected payments by neutral reason (raw codes are mapped and merged here and never leave the server). */
export async function declinesByReason(
  db: Db,
  s: Scope,
  r: Range,
  f: Filters,
): Promise<Map<KpiDeclineReason, { count: number; amount: number }>> {
  const rows = await run<{ code: string | null; n: number; amount: number }>(
    db,
    cat(
      frag('SELECT failure_code AS code, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM payments WHERE'),
      scopeSql('', s, r),
      frag("AND status = 'failed'"),
      paymentFilters(noStatus(f)),
      frag('GROUP BY 1'),
    ),
  );
  const out = new Map<KpiDeclineReason, { count: number; amount: number }>();
  for (const x of rows) {
    const k = declineReason(x.code);
    const m = out.get(k) ?? { count: 0, amount: 0 };
    m.count += num(x.n);
    m.amount += num(x.amount);
    out.set(k, m);
  }
  return out;
}

/** Checkout links created in the range and what became of them. Only the amount filter applies (a link has no method or brand yet). */
export async function sessionFunnel(db: Db, s: Scope, r: Range, f: Filters, nowIso: string) {
  const amountSql = cat(
    f.minAmount !== undefined ? frag('AND s.amount >= ?', f.minAmount) : null,
    f.maxAmount !== undefined ? frag('AND s.amount <= ?', f.maxAmount) : null,
  );
  const x = (
    await run<Record<string, unknown>>(
      db,
      cat(
        frag(
          `SELECT COUNT(*) AS created,
              COUNT(*) FILTER (WHERE s.status = 'open' AND s.expires_at > ?) AS open,
              COUNT(*) FILTER (WHERE s.status = 'expired' OR (s.status = 'open' AND s.expires_at <= ?)) AS expired,
              COUNT(*) FILTER (WHERE s.status = 'completed') AS attempted,
              COUNT(*) FILTER (WHERE s.status = 'completed' AND p.status <> 'failed') AS approved,
              COUNT(*) FILTER (WHERE s.status = 'completed' AND p.status = 'failed') AS rejected
         FROM checkout_sessions s
         LEFT JOIN payments p ON p.id = s.id AND p.account_id = s.account_id AND p.mode = s.mode
        WHERE`,
          nowIso,
          nowIso,
        ),
        scopeSql('s.', s, r),
        amountSql,
      ),
    )
  )[0]!;
  return {
    created: num(x.created),
    open: num(x.open),
    expired: num(x.expired),
    attempted: num(x.attempted),
    approved: num(x.approved),
    rejected: num(x.rejected),
  };
}

// ── refunds ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * FROM + WHERE of the refund events of a range; method / brand / amount filters apply to the REFUNDED payment (joined in the same account and mode).
 * The payment is looked up per refund by its primary key (LATERAL): left to itself the planner scanned the account's whole payment index for every
 * refund (21 s on 100k payments).
 */
const refundFrom = (s: Scope, r: Range, f: Filters): Frag =>
  cat(
    frag(`FROM ledger_entries l
            LEFT JOIN LATERAL (
              SELECT id, status, method, card_brand, amount, created_at FROM payments
               WHERE id = l.ref_id AND account_id = l.account_id AND mode = l.mode) p ON true
           WHERE`),
    scopeSql('l.', s, r),
    frag("AND l.type = 'refund'"),
    paymentFilters(noStatus(f), 'p.'),
  );

export async function refundSeries(
  db: Db,
  s: Scope,
  r: Range,
  f: Filters,
  tz: string,
  size: KpiBucketSize,
): Promise<Map<string, { count: number; amount: number }>> {
  const rows = await run<{ d: string; n: number; amt: number }>(
    db,
    cat(
      frag('SELECT'),
      bucketExpr('l.created_at', tz, size),
      frag('AS d, COUNT(*) AS n, COALESCE(-SUM(l.amount), 0) AS amt'),
      refundFrom(s, r, f),
      frag('GROUP BY 1'),
    ),
  );
  return new Map(rows.map((x) => [x.d, { count: num(x.n), amount: num(x.amt) }]));
}

export async function refundTotals(db: Db, s: Scope, r: Range, f: Filters) {
  const x = (
    await run<Record<string, unknown>>(
      db,
      cat(
        frag(`SELECT COUNT(*) AS n, COALESCE(-SUM(l.amount), 0) AS amt,
                COUNT(*) FILTER (WHERE p.status = 'refunded') AS full_n,
                AVG(EXTRACT(EPOCH FROM (l.created_at::timestamptz - p.created_at::timestamptz)) / 3600) FILTER (WHERE p.id IS NOT NULL) AS avg_h`),
        refundFrom(s, r, f),
      ),
    )
  )[0]!;
  const n = num(x.n);
  return {
    count: n,
    amount: num(x.amt),
    full: num(x.full_n),
    partial: n - num(x.full_n),
    averageHoursToRefund: x.avg_h === null || x.avg_h === undefined ? null : Math.max(0, Number(x.avg_h)),
  };
}

const REFUND_DIM = { method: "COALESCE(p.method, 'unknown')", brand: "COALESCE(p.card_brand, 'other')" } as const;
export async function refundsBy(
  db: Db,
  s: Scope,
  r: Range,
  f: Filters,
  dim: keyof typeof REFUND_DIM,
): Promise<Map<string, { count: number; amount: number }>> {
  const rows = await run<{ k: string; n: number; amt: number }>(
    db,
    cat(frag(`SELECT ${REFUND_DIM[dim]} AS k, COUNT(*) AS n, COALESCE(-SUM(l.amount), 0) AS amt`), refundFrom(s, r, f), frag('GROUP BY 1')),
  );
  return new Map(rows.map((x) => [x.k, { count: num(x.n), amount: num(x.amt) }]));
}

const bandCase = KPI_REFUND_BAND_HOURS.map((h, i) => `WHEN h < ${h} THEN ${i}`).join(' '); // fixed constants
export async function refundTimeBands(db: Db, s: Scope, r: Range, f: Filters) {
  const rows = await run<{ band: number; n: number }>(
    db,
    cat(
      frag(`SELECT CASE ${bandCase} ELSE ${KPI_REFUND_BAND_HOURS.length} END AS band, COUNT(*) AS n FROM (
              SELECT EXTRACT(EPOCH FROM (l.created_at::timestamptz - p.created_at::timestamptz)) / 3600 AS h`),
      refundFrom(s, r, f),
      frag('AND p.id IS NOT NULL) t GROUP BY 1'),
    ),
  );
  const by = new Map(rows.map((x) => [Number(x.band), num(x.n)]));
  return [...KPI_REFUND_BAND_HOURS, null].map((upToHours, i) => ({ upToHours, count: by.get(i) ?? 0 }));
}

// ── customers ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const HAS_EMAIL = "customer_email IS NOT NULL AND trim(customer_email) <> ''";
/** Each distinct customer's first approved payment up to the end of the range (all filters off: "new" and "returning" do not depend on a filter). */
const firstsCte = (s: Scope, r: Range): Frag =>
  frag(
    `firsts AS (SELECT lower(trim(customer_email)) AS e, MIN(created_at) AS first_at FROM payments
                 WHERE account_id = ? AND mode = ? AND currency = ? AND status <> 'failed' AND ${HAS_EMAIL} AND created_at < ?
                 GROUP BY 1)`,
    s.accountId,
    s.mode,
    s.currency,
    r.to,
  );

export interface CustomerScan {
  agg: {
    unique: number;
    new: number;
    returning: number;
    repeat: number;
    payments: number;
    revenue: number;
    frequency: number[];
    top10: number;
    topTenPercent: number;
  };
  /** Approved payments of the range that carry no customer (they are not part of any customer figure). */
  without: number;
  /** Customers who paid in each bucket, and customers whose very first approved payment falls in it. */
  active: Map<string, number>;
  fresh: Map<string, number>;
}
const NULLS = (n: number) => Array.from({ length: n }, (_, i) => `NULL AS c${i + 2}`).join(', ');
/**
 * Everything the Customers report needs in ONE statement per window: the window's approved payments are read once (`w`), and each customer's first
 * payment ever up to the end of the range once (`firsts`). Distinct customers are counted in SQL: only integers leave the database, never an e-mail.
 */
export async function customerScan(db: Db, s: Scope, r: Range, f: Filters, tz: string, size: KpiBucketSize): Promise<CustomerScan> {
  const rows = await run<Record<string, unknown>>(
    db,
    cat(
      frag('WITH'),
      firstsCte(s, r),
      frag(`, w AS (SELECT CASE WHEN ${HAS_EMAIL} THEN lower(trim(customer_email)) END AS e, amount,`),
      bucketExpr('created_at', tz, size),
      frag('AS b FROM payments WHERE'),
      scopeSql('', s, r),
      frag("AND status <> 'failed'"),
      paymentFilters(noStatus(f)),
      frag(
        `), per AS (SELECT e, COUNT(*) AS n, SUM(amount) AS amt FROM w WHERE e IS NOT NULL GROUP BY e),
          ranked AS (SELECT p.n, p.amt, f.first_at, ROW_NUMBER() OVER (ORDER BY p.amt DESC, p.e) AS rk, COUNT(*) OVER () AS total
                       FROM per p JOIN firsts f ON f.e = p.e)
          SELECT 'agg' AS kind, NULL::text AS d,
                 COUNT(*) AS c1, COUNT(*) FILTER (WHERE first_at >= ?) AS c2, COUNT(*) FILTER (WHERE first_at < ?) AS c3, COUNT(*) FILTER (WHERE n > 1) AS c4,
                 COALESCE(SUM(n), 0) AS c5, COALESCE(SUM(amt), 0) AS c6,
                 COUNT(*) FILTER (WHERE n = 1) AS c7, COUNT(*) FILTER (WHERE n = 2) AS c8, COUNT(*) FILTER (WHERE n = 3) AS c9,
                 COUNT(*) FILTER (WHERE n BETWEEN 4 AND 5) AS c10, COUNT(*) FILTER (WHERE n >= 6) AS c11,
                 COALESCE(SUM(amt) FILTER (WHERE rk <= 10), 0) AS c12,
                 COALESCE(SUM(amt) FILTER (WHERE rk <= GREATEST(1, CEIL(total * 0.1))), 0) AS c13
            FROM ranked
          UNION ALL SELECT 'without', NULL, COUNT(*), ${NULLS(12)} FROM w WHERE e IS NULL
          UNION ALL SELECT 'active', b, COUNT(DISTINCT e), ${NULLS(12)} FROM w WHERE e IS NOT NULL GROUP BY b
          UNION ALL SELECT 'fresh',`,
        r.from,
        r.from,
      ),
      bucketExpr('first_at', tz, size),
      frag(`, COUNT(*), ${NULLS(12)} FROM firsts WHERE first_at >= ? GROUP BY 2`, r.from),
    ),
  );
  const out: CustomerScan = {
    agg: { unique: 0, new: 0, returning: 0, repeat: 0, payments: 0, revenue: 0, frequency: [0, 0, 0, 0, 0], top10: 0, topTenPercent: 0 },
    without: 0,
    active: new Map(),
    fresh: new Map(),
  };
  for (const x of rows) {
    const c = (k: number) => num(x[`c${k}`]);
    if (x.kind === 'agg')
      out.agg = {
        unique: c(1),
        new: c(2),
        returning: c(3),
        repeat: c(4),
        payments: c(5),
        revenue: c(6),
        frequency: [c(7), c(8), c(9), c(10), c(11)],
        top10: c(12),
        topTenPercent: c(13),
      };
    else if (x.kind === 'without') out.without = c(1);
    else if (x.kind === 'active') out.active.set(String(x.d), c(1));
    else if (x.kind === 'fresh') out.fresh.set(String(x.d), c(1));
  }
  return out;
}

export const MIN_CUSTOMER_PAYMENTS = KPI_MIN_CUSTOMER_PAYMENTS;

// ── payouts and balance ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface PayoutDbRow {
  amount: number;
  status: 'pending' | 'in_transit' | 'paid' | 'failed' | 'canceled';
  mode: 'test' | 'live';
  created_at: string;
  arrival_date: string;
  processed_at: string | null;
  fee: number;
  usdt_amount: number;
  network: string | null;
}
const PAYOUT_ROW_CAP = 20_000;
/** The withdrawals of a range (they are few by nature: a person asks for one at a time). A cap protects the server from a pathological account. */
export async function payoutRows(db: Db, s: Scope, r: Range): Promise<PayoutDbRow[]> {
  const rows = await run<PayoutDbRow>(
    db,
    cat(
      frag('SELECT amount, status, mode, created_at, arrival_date, processed_at, fee, usdt_amount, network FROM payouts WHERE'),
      scopeSql('', s, r),
      frag(`ORDER BY created_at ASC LIMIT ${PAYOUT_ROW_CAP + 1}`),
    ),
  );
  if (rows.length > PAYOUT_ROW_CAP)
    throw new AppError('validation_error', 'There are too many withdrawals in this period. Choose a shorter one.', 400);
  return rows;
}

/** Ledger movements per bucket by the time they were booked, and by the time they became available (GREATEST of both), plus the balances before the range. */
export async function ledgerDeltas(db: Db, s: Scope, r: Range, tz: string, size: KpiBucketSize) {
  const scope = (): Frag => frag('account_id = ? AND mode = ? AND currency = ?', s.accountId, s.mode, s.currency);
  const booked = await run<{ d: string; amt: number }>(
    db,
    cat(
      frag('SELECT'),
      bucketExpr('created_at', tz, size),
      frag('AS d, SUM(amount) AS amt FROM ledger_entries WHERE'),
      scopeSql('', s, r),
      frag('GROUP BY 1'),
    ),
  );
  const eff = 'GREATEST(created_at, available_on)';
  const avail = await run<{ d: string; amt: number }>(
    db,
    cat(
      frag('SELECT'),
      bucketExpr(eff, tz, size),
      frag(`AS d, SUM(amount) AS amt FROM ledger_entries WHERE`),
      scope(),
      frag(`AND created_at < ? AND ${eff} >= ? AND ${eff} < ? GROUP BY 1`, r.to, r.from, r.to),
    ),
  );
  const open = (
    await run<{ total0: number; avail0: number }>(
      db,
      cat(
        frag(
          `SELECT COALESCE(SUM(amount) FILTER (WHERE created_at < ?), 0) AS total0,
                  COALESCE(SUM(amount) FILTER (WHERE ${eff} < ?), 0) AS avail0 FROM ledger_entries WHERE`,
          r.from,
          r.from,
        ),
        scope(),
        frag('AND created_at < ?', r.to),
      ),
    )
  )[0];
  return {
    booked: new Map(booked.map((x) => [x.d, num(x.amt)])),
    available: new Map(avail.map((x) => [x.d, num(x.amt)])),
    total0: num(open?.total0),
    avail0: num(open?.avail0),
  };
}

// ── fees ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface FeeAgg {
  fees: number;
  gross: number;
  approved: number;
  percentagePart: number;
  fixedPart: number;
  untracked: number;
}
export const zeroFees = (): FeeAgg => ({ fees: 0, gross: 0, approved: 0, percentagePart: 0, fixedPart: 0, untracked: 0 });
const FEE_COLS = `COALESCE(SUM(fee), 0) AS fees, COALESCE(SUM(amount), 0) AS gross, COUNT(*) AS approved,
       COALESCE(SUM(CASE WHEN fee_percent_bps IS NOT NULL THEN fee - LEAST(COALESCE(fee_fixed, 0), fee) END), 0) AS pct_part,
       COALESCE(SUM(CASE WHEN fee_percent_bps IS NOT NULL THEN LEAST(COALESCE(fee_fixed, 0), fee) END), 0) AS fixed_part,
       COALESCE(SUM(CASE WHEN fee_percent_bps IS NULL THEN fee END), 0) AS untracked`;
const feeOf = (x: Record<string, unknown>): FeeAgg => ({
  fees: num(x.fees),
  gross: num(x.gross),
  approved: num(x.approved),
  percentagePart: num(x.pct_part),
  fixedPart: num(x.fixed_part),
  untracked: num(x.untracked),
});
/** Fees charged on approved payments, per bucket (fixed vs percentage parts come from the rate snapshot stored on each payment). */
export async function feeSeries(db: Db, s: Scope, r: Range, f: Filters, tz: string, size: KpiBucketSize): Promise<Map<string, FeeAgg>> {
  const rows = await run<{ d: string } & Record<string, unknown>>(
    db,
    cat(
      frag('SELECT'),
      bucketExpr('created_at', tz, size),
      frag(`AS d, ${FEE_COLS} FROM payments WHERE`),
      scopeSql('', s, r),
      frag("AND status <> 'failed'"),
      paymentFilters(f),
      frag('GROUP BY 1'),
    ),
  );
  return new Map(rows.map((x) => [x.d, feeOf(x)]));
}
export async function feesByMethod(db: Db, s: Scope, r: Range, f: Filters): Promise<Map<string, FeeAgg>> {
  const rows = await run<{ k: string } & Record<string, unknown>>(
    db,
    cat(
      frag(`SELECT method AS k, ${FEE_COLS} FROM payments WHERE`),
      scopeSql('', s, r),
      frag("AND status <> 'failed'"),
      paymentFilters(f),
      frag('GROUP BY 1'),
    ),
  );
  return new Map(rows.map((x) => [x.k, feeOf(x)]));
}

// ── compare builder ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type CompareDim = 'total' | 'time' | 'method' | 'brand' | 'weekday' | 'hour';
/** Grouping key of a statement on `payments` (fixed SQL per allow-listed dimension; weekday 0 = Monday, hour 0-23, both as text). */
function paymentKey(dim: CompareDim, tz: string, size: KpiBucketSize): Frag {
  switch (dim) {
    case 'total':
      return frag("'all'");
    case 'time':
      return bucketExpr('created_at', tz, size);
    case 'method':
      return frag('method');
    case 'brand':
      return frag("COALESCE(card_brand, 'other')");
    case 'weekday':
      return cat(frag('('), isoDow('created_at', tz), frag('- 1)::text'));
    case 'hour':
      return cat(frag('('), hourOf('created_at', tz), frag(')::text'));
  }
}
/** Grouping key of a refund statement: when it is about time the refund's own time counts; method and brand are the refunded payment's. */
function refundKey(dim: CompareDim, tz: string, size: KpiBucketSize): Frag {
  switch (dim) {
    case 'total':
      return frag("'all'");
    case 'time':
      return bucketExpr('l.created_at', tz, size);
    case 'method':
      return frag("COALESCE(p.method, 'unknown')");
    case 'brand':
      return frag("COALESCE(p.card_brand, 'other')");
    case 'weekday':
      return cat(frag('('), isoDow('l.created_at', tz), frag('- 1)::text'));
    case 'hour':
      return cat(frag('('), hourOf('l.created_at', tz), frag(')::text'));
  }
}
export async function paymentsByDim(
  db: Db,
  s: Scope,
  r: Range,
  f: Filters,
  dim: CompareDim,
  tz: string,
  size: KpiBucketSize,
): Promise<Map<string, SalesAgg>> {
  const rows = await run<{ k: string }>(
    db,
    cat(
      frag('SELECT'),
      paymentKey(dim, tz, size),
      frag(`AS k, ${SALES_COLS} FROM payments WHERE`),
      scopeSql('', s, r),
      paymentFilters(f),
      frag('GROUP BY 1'),
    ),
  );
  return new Map(rows.map((x) => [x.k, salesOf(x as never)]));
}
export async function refundsByDim(
  db: Db,
  s: Scope,
  r: Range,
  f: Filters,
  dim: CompareDim,
  tz: string,
  size: KpiBucketSize,
): Promise<Map<string, { count: number; amount: number }>> {
  const rows = await run<{ k: string; n: number; amt: number }>(
    db,
    cat(
      frag('SELECT'),
      refundKey(dim, tz, size),
      frag('AS k, COUNT(*) AS n, COALESCE(-SUM(l.amount), 0) AS amt'),
      refundFrom(s, r, f),
      frag('GROUP BY 1'),
    ),
  );
  return new Map(rows.map((x) => [x.k, { count: num(x.n), amount: num(x.amt) }]));
}
