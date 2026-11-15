import {
  KPI_FREQUENCY_KEYS,
  PAYOUT_NETWORKS,
  PAYOUT_STATUSES,
  bucketStart,
  dayKeyOf,
  type KpiCompareDimension,
  type KpiCompareMetric,
  type KpiCompareQuery,
  type KpiCompareReport,
  type KpiCustomersReport,
  type KpiFeesReport,
  type KpiPaymentsReport,
  type KpiPayoutsReport,
  type KpiRefundsReport,
  type KpiReportQuery,
  type KpiSalesReport,
  KPI_DECLINE_REASONS,
} from '@cashew/shared';
import type { Db } from '../../../db/client.js';
import { payoutStatusAt } from '../../payments/payouts.js';
import {
  MIN_CUSTOMER_PAYMENTS,
  approvedGross,
  bandsOf,
  customerScan,
  declinesByReason,
  feeSeries,
  feesByMethod,
  ledgerDeltas,
  paymentsByDim,
  paymentsScan,
  payoutRows,
  refundSeries,
  refundTimeBands,
  refundTotals,
  refundsBy,
  refundsByDim,
  sessionFunnel,
  zeroFees,
  zeroSales,
  type CustomerScan,
  type FeeAgg,
  type PayoutDbRow,
  type SalesAgg,
} from './data.js';
import { filtersOf, type Filters, type Scope } from './sql.js';
import { metaFor, resolveWindows, type ResolvedWindow, type Windows } from './window.js';

/**
 * One builder per topic of the KPI page. Each resolves the windows (current and, when asked, the comparison), runs its statements in ONE read-only
 * transaction with a short statement timeout, and returns the typed report. The account always comes from the session. `now` is injectable.
 */
const STATEMENT_TIMEOUT_MS = 8_000;
async function readOnly<T>(db: Db, fn: () => Promise<T>): Promise<T> {
  return db.tx(async () => {
    await db.run(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    await db.run('SET TRANSACTION READ ONLY'); // a report can never write, whatever a future bug does
    return fn();
  });
}

interface Run {
  db: Db;
  w: Windows;
  q: KpiReportQuery;
  scope: Scope;
  f: Filters;
  now: Date;
}
const prepare = async (db: Db, accountId: string, q: KpiReportQuery, now: Date): Promise<Run> => ({
  db,
  w: await resolveWindows(db, q),
  q,
  scope: { accountId, mode: q.mode, currency: q.currency },
  f: filtersOf(q),
  now,
});
/** Runs `fn` for the period and, when there is one, for the comparison period. */
async function both<T>(r: Run, fn: (win: ResolvedWindow) => Promise<T>): Promise<{ cur: T; cmp: T | null }> {
  const cur = await fn(r.w.current);
  return { cur, cmp: r.w.comparison ? await fn(r.w.comparison) : null };
}
const noStatus = (f: Filters): Filters => {
  const { status: _s, ...rest } = f;
  return rest;
};

const sumOf = <T extends object>(m: Map<string, T>, zero: () => T): T => {
  const out = zero() as Record<string, number>;
  for (const v of m.values()) for (const [k, x] of Object.entries(v)) out[k] = (out[k] ?? 0) + (x as number);
  return out as T;
};
const series = <T extends object, P>(win: ResolvedWindow, m: Map<string, T>, zero: () => T, pick: (v: T) => P) =>
  win.keys.map((date) => ({ date, ...pick(m.get(date) ?? zero()) }));

/** Rows of a by-method / by-brand table: every key seen in either window, biggest first, each with its comparison value. */
function mergeDim<T extends object, P extends object>(
  cur: Map<string, T>,
  cmp: Map<string, T> | null,
  zero: () => T,
  pick: (v: T) => P,
  weight: (v: T) => number,
) {
  const keys = new Set([...cur.keys(), ...(cmp ? cmp.keys() : [])]);
  return [...keys]
    .map((key) => {
      const c = cur.get(key) ?? zero();
      return { key, w: weight(c), ...pick(c), previous: cmp ? pick(cmp.get(key) ?? zero()) : null };
    })
    .sort((a, b) => b.w - a.w || (a.key < b.key ? -1 : 1))
    .map(({ w: _w, ...row }) => row);
}

// ── sales ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function salesReport(db: Db, accountId: string, q: KpiReportQuery, now = new Date()): Promise<KpiSalesReport> {
  const r = await prepare(db, accountId, q, now);
  return readOnly(db, async () => {
    // one pass per window: the period gives everything, the comparison only what it is compared on
    const cur = await paymentsScan(db, r.scope, r.w.current.range, r.f, r.w.zone, r.w.bucket, [
      'series',
      'method',
      'brand',
      'dist',
      'band',
    ]);
    const cmp = r.w.comparison
      ? await paymentsScan(db, r.scope, r.w.comparison.range, r.f, r.w.zone, r.w.bucket, ['series', 'method', 'brand'])
      : null;
    const pickSales = (v: SalesAgg): SalesAgg => ({ gross: v.gross, fees: v.fees, approved: v.approved, rejected: v.rejected });
    return {
      meta: metaFor('sales', q, r.w, ['method', 'brand', 'status', 'amount'], now),
      totals: { current: sumOf(cur.series, zeroSales), previous: cmp ? sumOf(cmp.series, zeroSales) : null },
      series: series(r.w.current, cur.series, zeroSales, pickSales),
      compareSeries: r.w.comparison && cmp ? series(r.w.comparison, cmp.series, zeroSales, pickSales) : null,
      byMethod: mergeDim(cur.byMethod, cmp?.byMethod ?? null, zeroSales, pickSales, (v) => v.gross),
      byBrand: mergeDim(cur.byBrand, cmp?.byBrand ?? null, zeroSales, pickSales, (v) => v.gross),
      ticketBands: bandsOf(cur.bands),
      weekdays: cur.weekdays,
      hours: cur.hours,
    };
  });
}

// ── payments & approval ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function paymentsReport(db: Db, accountId: string, q: KpiReportQuery, now = new Date()): Promise<KpiPaymentsReport> {
  const r = await prepare(db, accountId, q, now);
  const f = noStatus(r.f); // an approval report looks at BOTH outcomes: a status filter would hide one of them
  return readOnly(db, async () => {
    const scan = await both(r, (w) => paymentsScan(db, r.scope, w.range, f, r.w.zone, r.w.bucket, ['series', 'method', 'brand']));
    const ser = { cur: scan.cur.series, cmp: scan.cmp?.series ?? null };
    const meth = { cur: scan.cur.byMethod, cmp: scan.cmp?.byMethod ?? null };
    const brand = { cur: scan.cur.byBrand, cmp: scan.cmp?.byBrand ?? null };
    const why = await both(r, (w) => declinesByReason(db, r.scope, w.range, f));
    const fun = await both(r, (w) => sessionFunnel(db, r.scope, w.range, f, now.toISOString()));
    const pick = (v: SalesAgg) => ({ approved: v.approved, rejected: v.rejected });
    const total = (m: Map<string, SalesAgg>) => pick(sumOf(m, zeroSales));
    return {
      meta: metaFor('payments', q, r.w, ['method', 'brand', 'amount'], now),
      totals: { current: total(ser.cur), previous: ser.cmp ? total(ser.cmp) : null },
      series: series(r.w.current, ser.cur, zeroSales, pick),
      compareSeries: r.w.comparison && ser.cmp ? series(r.w.comparison, ser.cmp, zeroSales, pick) : null,
      reasons: KPI_DECLINE_REASONS.map((reason) => ({
        reason,
        count: why.cur.get(reason)?.count ?? 0,
        amount: why.cur.get(reason)?.amount ?? 0,
        previousCount: why.cmp ? (why.cmp.get(reason)?.count ?? 0) : null,
      }))
        .filter((x) => x.count > 0 || (x.previousCount ?? 0) > 0)
        .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
      byMethod: mergeDim(meth.cur, meth.cmp, zeroSales, pick, (v) => v.approved + v.rejected),
      byBrand: mergeDim(brand.cur, brand.cmp, zeroSales, pick, (v) => v.approved + v.rejected),
      funnel: {
        ...fun.cur,
        previous: fun.cmp ? { created: fun.cmp.created, attempted: fun.cmp.attempted, approved: fun.cmp.approved } : null,
      },
    };
  });
}

// ── refunds ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function refundsReport(db: Db, accountId: string, q: KpiReportQuery, now = new Date()): Promise<KpiRefundsReport> {
  const r = await prepare(db, accountId, q, now);
  const f = noStatus(r.f);
  return readOnly(db, async () => {
    const tot = await both(r, async (w) => ({
      ...(await refundTotals(db, r.scope, w.range, f)),
      gross: await approvedGross(db, r.scope, w.range, f),
    }));
    const ser = await both(r, (w) => refundSeries(db, r.scope, w.range, f, r.w.zone, r.w.bucket));
    const meth = await both(r, (w) => refundsBy(db, r.scope, w.range, f, 'method'));
    const brand = await both(r, (w) => refundsBy(db, r.scope, w.range, f, 'brand'));
    const bands = await refundTimeBands(db, r.scope, r.w.current.range, f);
    const zero = () => ({ count: 0, amount: 0 });
    const id = (v: { count: number; amount: number }) => v;
    return {
      meta: metaFor('refunds', q, r.w, ['method', 'brand', 'amount'], now),
      totals: { current: tot.cur, previous: tot.cmp },
      series: series(r.w.current, ser.cur, zero, id),
      compareSeries: r.w.comparison && ser.cmp ? series(r.w.comparison, ser.cmp, zero, id) : null,
      byMethod: mergeDim(meth.cur, meth.cmp, zero, id, (v) => v.amount),
      byBrand: mergeDim(brand.cur, brand.cmp, zero, id, (v) => v.amount),
      timeToRefund: bands,
    };
  });
}

// ── customers ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function customersReport(db: Db, accountId: string, q: KpiReportQuery, now = new Date()): Promise<KpiCustomersReport> {
  const r = await prepare(db, accountId, q, now);
  const f = noStatus(r.f);
  return readOnly(db, async () => {
    const scan = await both(r, (w) => customerScan(db, r.scope, w.range, f, r.w.zone, r.w.bucket));
    const totals = (a: CustomerScan) => ({
      unique: a.agg.unique,
      new: a.agg.new,
      returning: a.agg.returning,
      repeat: a.agg.repeat,
      payments: a.agg.payments,
      withoutCustomer: a.without,
      revenue: a.agg.revenue,
    });
    const points = (w: ResolvedWindow, s: CustomerScan) =>
      w.keys.map((date) => ({ date, active: s.active.get(date) ?? 0, new: s.fresh.get(date) ?? 0 }));
    const c = scan.cur.agg;
    // Too few payments say nothing about concentration (and one customer would read as "100 %"): the share is withheld.
    const enough = c.payments >= MIN_CUSTOMER_PAYMENTS && c.revenue > 0;
    return {
      meta: metaFor('customers', q, r.w, ['method', 'brand', 'amount'], now),
      totals: { current: totals(scan.cur), previous: scan.cmp ? totals(scan.cmp) : null },
      series: points(r.w.current, scan.cur),
      compareSeries: r.w.comparison && scan.cmp ? points(r.w.comparison, scan.cmp) : null,
      frequency: KPI_FREQUENCY_KEYS.map((key, i) => ({ key, customers: c.frequency[i] ?? 0 })),
      concentration: enough ? { top10: c.top10 / c.revenue, topTenPercent: c.topTenPercent / c.revenue } : null,
    };
  });
}

// ── payouts ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
interface PayoutAgg {
  count: number;
  gross: number;
  fee: number;
  usdt: number;
  paidCount: number;
  paidUsdt: number;
  pendingGross: number;
  averageHoursToPaid: number | null;
}
/** Withdrawals of one window, with the status they have NOW (a test payout follows the simulated clock; a live one is what staff stored). */
function aggregatePayoutRows(rows: PayoutDbRow[], r: Run, w: ResolvedWindow) {
  const nowMs = r.now.getTime();
  const byStatus = new Map(PAYOUT_STATUSES.map((s) => [s, { status: s, count: 0, gross: 0, usdt: 0 }]));
  const byNetwork = new Map<
    string,
    { network: (typeof PAYOUT_NETWORKS)[number] | 'other'; count: number; gross: number; fee: number; usdt: number }
  >();
  const points = new Map<string, { count: number; gross: number; usdt: number }>();
  const totals: PayoutAgg = { count: 0, gross: 0, fee: 0, usdt: 0, paidCount: 0, paidUsdt: 0, pendingGross: 0, averageHoursToPaid: null };
  let paidHours = 0;
  for (const p of rows) {
    const status = payoutStatusAt(p, nowMs);
    const gross = Number(p.amount);
    const usdt = Number(p.usdt_amount);
    const fee = Number(p.fee);
    const slot = byStatus.get(status);
    if (slot) {
      slot.count++;
      slot.gross += gross;
      slot.usdt += usdt;
    }
    if (status === 'failed' || status === 'canceled') continue; // money that came back is not a withdrawal
    totals.count++;
    totals.gross += gross;
    totals.fee += fee;
    totals.usdt += usdt;
    if (status === 'pending' || status === 'in_transit') totals.pendingGross += gross;
    if (status === 'paid') {
      totals.paidCount++;
      totals.paidUsdt += usdt;
      paidHours +=
        Math.max(0, Date.parse(p.mode === 'live' ? (p.processed_at ?? p.arrival_date) : p.arrival_date) - Date.parse(p.created_at)) /
        3_600_000;
    }
    const net = (PAYOUT_NETWORKS as readonly string[]).includes(p.network ?? '')
      ? (p.network as (typeof PAYOUT_NETWORKS)[number])
      : 'other';
    const n = byNetwork.get(net) ?? { network: net, count: 0, gross: 0, fee: 0, usdt: 0 };
    n.count++;
    n.gross += gross;
    n.fee += fee;
    n.usdt += usdt;
    byNetwork.set(net, n);
    const key = dayKeyOf(bucketStart(r.w.clock.localDay(Date.parse(p.created_at)), r.w.bucket));
    const b = points.get(key) ?? { count: 0, gross: 0, usdt: 0 };
    b.count++;
    b.gross += gross;
    b.usdt += usdt;
    points.set(key, b);
  }
  totals.averageHoursToPaid = totals.paidCount ? paidHours / totals.paidCount : null;
  return {
    totals,
    byStatus: [...byStatus.values()],
    byNetwork: [...byNetwork.values()].sort((a, b) => b.gross - a.gross),
    series: series(
      w,
      points,
      () => ({ count: 0, gross: 0, usdt: 0 }),
      (v) => v,
    ),
  };
}

export async function payoutsReport(db: Db, accountId: string, q: KpiReportQuery, now = new Date()): Promise<KpiPayoutsReport> {
  const r = await prepare(db, accountId, q, now);
  return readOnly(db, async () => {
    const rows = await both(r, (w) => payoutRows(db, r.scope, w.range));
    const cur = aggregatePayoutRows(rows.cur, r, r.w.current);
    const cmp = r.w.comparison && rows.cmp ? aggregatePayoutRows(rows.cmp, r, r.w.comparison) : null;
    const led = await ledgerDeltas(db, r.scope, r.w.current.range, r.w.zone, r.w.bucket);
    let total = led.total0;
    let avail = led.avail0;
    const balance = r.w.current.keys.map((date) => {
      total += led.booked.get(date) ?? 0;
      avail += led.available.get(date) ?? 0;
      return { date, available: avail, pending: total - avail };
    });
    const last = balance.at(-1);
    return {
      meta: metaFor('payouts', q, r.w, [], now),
      totals: { current: cur.totals, previous: cmp?.totals ?? null },
      byStatus: cur.byStatus,
      byNetwork: cur.byNetwork,
      series: cur.series,
      compareSeries: cmp?.series ?? null,
      balance: { series: balance, available: last?.available ?? led.avail0, pending: last?.pending ?? led.total0 - led.avail0 },
    };
  });
}

// ── fees ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function feesReport(db: Db, accountId: string, q: KpiReportQuery, now = new Date()): Promise<KpiFeesReport> {
  const r = await prepare(db, accountId, q, now);
  return readOnly(db, async () => {
    const ser = await both(r, (w) => feeSeries(db, r.scope, w.range, r.f, r.w.zone, r.w.bucket));
    const meth = await both(r, (w) => feesByMethod(db, r.scope, w.range, r.f));
    const pay = await both(r, (w) => payoutRows(db, r.scope, w.range));
    const keep = (rows: PayoutDbRow[]) => rows.filter((p) => !['failed', 'canceled'].includes(payoutStatusAt(p, now.getTime())));
    const wd = (rows: PayoutDbRow[]) => {
      const k = keep(rows);
      return { count: k.length, fee: k.reduce((a, p) => a + Number(p.fee), 0) };
    };
    const pick = (v: FeeAgg) => ({ fees: v.fees, gross: v.gross, approved: v.approved });
    const sum = (m: Map<string, FeeAgg>) => sumOf(m, zeroFees);
    return {
      meta: metaFor('fees', q, r.w, ['method', 'brand', 'status', 'amount'], now),
      totals: { current: sum(ser.cur), previous: ser.cmp ? sum(ser.cmp) : null },
      series: series(r.w.current, ser.cur, zeroFees, pick),
      compareSeries: r.w.comparison && ser.cmp ? series(r.w.comparison, ser.cmp, zeroFees, pick) : null,
      byMethod: mergeDim(meth.cur, meth.cmp, zeroFees, pick, (v) => v.fees),
      withdrawals: { ...wd(pay.cur), previousFee: pay.cmp ? wd(pay.cmp).fee : null },
    };
  });
}

// ── compare builder ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
interface Cell {
  pay: SalesAgg;
  refund: { count: number; amount: number };
}
const emptyCell = (): Cell => ({ pay: zeroSales(), refund: { count: 0, amount: 0 } });

/** The value of one metric from the raw sums of a cell (rates and averages are null when there is nothing to divide by). */
export function metricOf(metric: KpiCompareMetric, c: Cell): number | null {
  const { gross, fees, approved, rejected } = c.pay;
  switch (metric) {
    case 'gross':
      return gross;
    case 'net':
      return gross - fees;
    case 'fees':
      return fees;
    case 'approved':
      return approved;
    case 'rejected':
      return rejected;
    case 'approval_rate':
      return approved + rejected > 0 ? approved / (approved + rejected) : null;
    case 'average_ticket':
      return approved > 0 ? Math.round(gross / approved) : null;
    case 'refund_amount':
      return c.refund.amount;
    case 'refund_count':
      return c.refund.count;
    case 'refund_rate':
      return gross > 0 ? c.refund.amount / gross : null;
  }
}

async function cellsOf(r: Run, w: ResolvedWindow, dim: KpiCompareDimension): Promise<Map<string, Cell>> {
  const pay = await paymentsByDim(r.db, r.scope, w.range, r.f, dim, r.w.zone, r.w.bucket);
  const ref = await refundsByDim(r.db, r.scope, w.range, noStatus(r.f), dim, r.w.zone, r.w.bucket);
  const out = new Map<string, Cell>();
  for (const [k, v] of pay) out.set(k, { ...emptyCell(), pay: v });
  for (const [k, v] of ref) out.set(k, { ...(out.get(k) ?? emptyCell()), refund: v });
  return out;
}
const totalCell = (m: Map<string, Cell>): Cell => {
  const t = emptyCell();
  for (const c of m.values()) {
    t.pay.gross += c.pay.gross;
    t.pay.fees += c.pay.fees;
    t.pay.approved += c.pay.approved;
    t.pay.rejected += c.pay.rejected;
    t.refund.count += c.refund.count;
    t.refund.amount += c.refund.amount;
  }
  return t;
};

export async function compareReport(db: Db, accountId: string, q: KpiCompareQuery, now = new Date()): Promise<KpiCompareReport> {
  const r = await prepare(db, accountId, q, now);
  const { metric, dimension } = q;
  return readOnly(db, async () => {
    const a = await cellsOf(r, r.w.current, dimension);
    const b = r.w.comparison ? await cellsOf(r, r.w.comparison, dimension) : null;
    const val = (m: Map<string, Cell> | null, key: string | undefined): number | null =>
      m === null || key === undefined ? null : metricOf(metric, m.get(key) ?? emptyCell());
    let rows: KpiCompareReport['rows'];
    if (dimension === 'time') {
      const ka = r.w.current.keys;
      const kb = r.w.comparison?.keys ?? [];
      rows = Array.from({ length: Math.max(ka.length, kb.length) }, (_, i) => ({
        key: ka[i] ?? kb[i]!,
        a: ka[i] === undefined ? null : val(a, ka[i]),
        b: b === null ? null : val(b, kb[i]),
        keyB: kb[i] ?? null,
      }));
    } else {
      const fixed =
        dimension === 'weekday'
          ? Array.from({ length: 7 }, (_, i) => String(i))
          : dimension === 'hour'
            ? Array.from({ length: 24 }, (_, i) => String(i))
            : null;
      const keys = fixed ?? [...new Set([...a.keys(), ...(b ? b.keys() : [])])];
      if (!fixed && dimension !== 'total') keys.sort((x, y) => (val(a, y) ?? -1) - (val(a, x) ?? -1) || (x < y ? -1 : 1)); // biggest first
      rows = keys.map((key) => ({ key, a: val(a, key), b: b === null ? null : val(b, key), keyB: b === null ? null : key }));
    }
    return {
      meta: metaFor('compare', q, r.w, ['method', 'brand', 'status', 'amount'], now),
      metric,
      dimension,
      rows,
      totals: { a: metricOf(metric, totalCell(a)), b: b ? metricOf(metric, totalCell(b)) : null },
    };
  });
}
