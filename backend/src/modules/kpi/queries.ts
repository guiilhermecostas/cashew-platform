import type { Currency, KpiBrand, KpiDeclineReason, KpiTotals, Mode } from '@cashew/shared';
import type { Db } from '../../db/client.js';
import { declineReason } from './reasons.js';
import type { PaymentRow, PayoutRow, RefundRow } from './aggregate.js';

/**
 * Every statement is parameterised and filtered by account_id AND mode AND currency AND a created_at range (the account id always
 * comes from the session). "A payment" means a row of `payments` (succeeded | failed | refunded): unpaid checkout links live in
 * their own table and never reach these queries. Approved = status <> 'failed'.
 * Times are ISO-8601 UTC strings, so range comparison on the text column is chronological (and uses idx_payments_acct).
 */
export interface Scope {
  accountId: string;
  mode: Mode;
  currency: Currency;
}
export interface Range {
  from: string; // inclusive
  to: string; // exclusive
}

/** The columns the buckets need, one row per payment in the window. */
export const paymentRows = (db: Db, s: Scope, r: Range): Promise<PaymentRow[]> =>
  db.all<PaymentRow>(
    `SELECT created_at, amount, fee, status FROM payments
      WHERE account_id = ? AND mode = ? AND currency = ? AND created_at >= ? AND created_at < ?`,
    s.accountId,
    s.mode,
    s.currency,
    r.from,
    r.to,
  );

/** Exact totals of the previous window (payment sums and refund sums); payouts are filled in by the caller. */
export async function previousTotals(db: Db, s: Scope, r: Range, into: KpiTotals): Promise<void> {
  const p = await db.one<{ gross: number; fees: number; approved: number; rejected: number }>(
    `SELECT COALESCE(SUM(CASE WHEN status <> 'failed' THEN amount END), 0) AS gross,
            COALESCE(SUM(CASE WHEN status <> 'failed' THEN fee END), 0)    AS fees,
            COUNT(CASE WHEN status <> 'failed' THEN 1 END)                 AS approved,
            COUNT(CASE WHEN status =  'failed' THEN 1 END)                 AS rejected
       FROM payments WHERE account_id = ? AND mode = ? AND currency = ? AND created_at >= ? AND created_at < ?`,
    s.accountId,
    s.mode,
    s.currency,
    r.from,
    r.to,
  );
  const f = await db.one<{ n: number; amount: number }>(
    `SELECT COUNT(*) AS n, COALESCE(-SUM(amount), 0) AS amount FROM ledger_entries
      WHERE account_id = ? AND mode = ? AND currency = ? AND type = 'refund' AND created_at >= ? AND created_at < ?`,
    s.accountId,
    s.mode,
    s.currency,
    r.from,
    r.to,
  );
  into.gross = Number(p?.gross ?? 0);
  into.fees = Number(p?.fees ?? 0);
  into.approved = Number(p?.approved ?? 0);
  into.rejected = Number(p?.rejected ?? 0);
  into.refundCount = Number(f?.n ?? 0);
  into.refundAmount = Number(f?.amount ?? 0);
}

/** Refund events of the window, with the time of the refunded payment (same account/mode, so a foreign payment can never be joined). */
export const refundRows = (db: Db, s: Scope, r: Range): Promise<RefundRow[]> =>
  db.all<RefundRow>(
    `SELECT l.ref_id AS id, -l.amount AS amount, l.created_at AS created_at, p.created_at AS payment_at
       FROM ledger_entries l
       LEFT JOIN LATERAL (SELECT created_at FROM payments WHERE id = l.ref_id AND account_id = l.account_id AND mode = l.mode) p ON true
      WHERE l.account_id = ? AND l.mode = ? AND l.currency = ? AND l.type = 'refund' AND l.created_at >= ? AND l.created_at < ?`,
    s.accountId,
    s.mode,
    s.currency,
    r.from,
    r.to,
  );

/** Payouts of the previous and the current window together (created_at range). */
export const payoutRows = (db: Db, s: Scope, r: Range): Promise<PayoutRow[]> =>
  db.all<PayoutRow>(
    `SELECT amount, status, mode, created_at, arrival_date, processed_at FROM payouts
      WHERE account_id = ? AND mode = ? AND currency = ? AND created_at >= ? AND created_at < ?`,
    s.accountId,
    s.mode,
    s.currency,
    r.from,
    r.to,
  );

/** Rejected payments by reason. Raw codes are mapped (and merged) here, so they never leave the server. */
export async function declineReasons(
  db: Db,
  s: Scope,
  r: Range,
): Promise<Array<{ reason: KpiDeclineReason; count: number; amount: number }>> {
  const rows = await db.all<{ code: string | null; n: number; amount: number }>(
    `SELECT failure_code AS code, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM payments
      WHERE account_id = ? AND mode = ? AND currency = ? AND status = 'failed' AND created_at >= ? AND created_at < ?
      GROUP BY failure_code`,
    s.accountId,
    s.mode,
    s.currency,
    r.from,
    r.to,
  );
  const merged = new Map<KpiDeclineReason, { reason: KpiDeclineReason; count: number; amount: number }>();
  for (const x of rows) {
    const reason = declineReason(x.code);
    const m = merged.get(reason) ?? { reason, count: 0, amount: 0 };
    m.count += Number(x.n);
    m.amount += Number(x.amount);
    merged.set(reason, m);
  }
  return [...merged.values()].sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

/** Approved vs rejected per card network; payments without a card network (wallets, bank methods) are grouped as "other". */
export async function brandSplit(db: Db, s: Scope, r: Range) {
  const rows = await db.all<{ brand: KpiBrand; ok: number; n: number; amount: number }>(
    `SELECT COALESCE(card_brand, 'other') AS brand, CASE WHEN status = 'failed' THEN 0 ELSE 1 END AS ok,
            COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount
       FROM payments WHERE account_id = ? AND mode = ? AND currency = ? AND created_at >= ? AND created_at < ?
      GROUP BY 1, 2`,
    s.accountId,
    s.mode,
    s.currency,
    r.from,
    r.to,
  );
  const by = new Map<KpiBrand, { brand: KpiBrand; approved: number; rejected: number; approvedAmount: number; rejectedAmount: number }>();
  for (const x of rows) {
    const b = by.get(x.brand) ?? { brand: x.brand, approved: 0, rejected: 0, approvedAmount: 0, rejectedAmount: 0 };
    if (x.ok) {
      b.approved += Number(x.n);
      b.approvedAmount += Number(x.amount);
    } else {
      b.rejected += Number(x.n);
      b.rejectedAmount += Number(x.amount);
    }
    by.set(x.brand, b);
  }
  const order: KpiBrand[] = ['visa', 'mastercard', 'other'];
  return order.filter((k) => by.has(k)).map((k) => by.get(k)!);
}

/** Distinct paying customers, computed in SQL: only three integers leave the database, never an e-mail. */
export async function customerCounts(db: Db, s: Scope, r: Range) {
  const x = await db.one<{ u: number; rep: number; n: number }>(
    `SELECT COUNT(*) AS u, COALESCE(SUM(CASE WHEN c > 1 THEN 1 ELSE 0 END), 0) AS rep, COALESCE(SUM(c), 0) AS n FROM (
        SELECT COUNT(*) AS c FROM payments
         WHERE account_id = ? AND mode = ? AND currency = ? AND status <> 'failed'
           AND customer_email IS NOT NULL AND trim(customer_email) <> '' AND created_at >= ? AND created_at < ?
         GROUP BY lower(trim(customer_email))) AS per_customer`,
    s.accountId,
    s.mode,
    s.currency,
    r.from,
    r.to,
  );
  return { unique: Number(x?.u ?? 0), repeat: Number(x?.rep ?? 0), payments: Number(x?.n ?? 0) };
}

/** Funds not yet available, per UTC hour, becoming available inside (from, to]. Reads the ledger only. */
export const upcomingSettlements = (db: Db, s: Scope, fromIso: string, toIso: string) =>
  db.all<{ hour: string; amount: number }>(
    `SELECT substr(available_on, 1, 13) AS hour, SUM(amount) AS amount FROM ledger_entries
      WHERE account_id = ? AND mode = ? AND currency = ? AND available_on > ? AND available_on <= ?
      GROUP BY 1 ORDER BY 1`,
    s.accountId,
    s.mode,
    s.currency,
    fromIso,
    toIso,
  );
