import type { ListPixChargesQuery, PixChargeDto, PixChargePageDto, PixFailureCode, PixStatus } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { decodeCursor, pageOf } from '../payments/cursor.js';
import { paymentsWhere } from '../payments/search.js';

/**
 * The dashboard's Pix list (ADR-0032): one line per payment link paid with Pix, showing its LATEST charge in whatever state it is in. This is the one place that
 * shows `pending` and `expired` charges (they are not payments, ADR-0010, so the ordinary payment list never has them); everything here is display only.
 *
 * The filters (search words, dates, keyset cursor) are the payment list's own: the inner query exposes the same column names, so `paymentsWhere` builds the
 * parameterised WHERE (account and mode always first, from the session, never from the filters) and nothing is written twice.
 */
interface Row {
  id: string;
  mode: 'test' | 'live';
  amount: number | string;
  currency: 'BRL';
  fee: number | string;
  net: number | string;
  status: PixStatus;
  failure_code: PixFailureCode | null;
  description: string | null;
  customer_email: string | null;
  created_at: string;
  expires_at: string;
  paid_at: string | null;
  refunded_at: string | null;
  has_payment: boolean;
}

const toDto = (r: Row): PixChargeDto => ({
  id: r.id,
  mode: r.mode,
  amount: Number(r.amount),
  currency: r.currency,
  fee: Number(r.fee),
  net: Number(r.net),
  pixStatus: r.status,
  failureCode: r.failure_code,
  description: r.description,
  customerEmail: r.customer_email,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  paidAt: r.paid_at,
  refundedAt: r.refunded_at,
  hasPayment: !!r.has_payment,
});

/** The latest charge of every Pix link of the account, shaped like a payment row (so the payment list's filters apply unchanged). */
const CHARGES = `(SELECT s.id, s.account_id, s.mode, s.amount, s.currency, s.description, s.customer_email, c.created_at, 'pix' AS method,
         NULL::text AS card_brand, c.status, c.failure_code, c.expires_at, c.paid_at, c.refunded_at,
         COALESCE(p.fee, 0) AS fee, COALESCE(p.net, 0) AS net, (p.id IS NOT NULL) AS has_payment
    FROM checkout_sessions s
    JOIN LATERAL (SELECT x.* FROM pix_charges x WHERE x.session_id = s.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1) c ON true
    LEFT JOIN payments p ON p.id = s.id AND p.account_id = s.account_id
   WHERE s.account_id = ? AND s.mode = ?) t`;

export async function listPixCharges(ctx: Ctx, accountId: string, q: ListPixChargesQuery): Promise<PixChargePageDto> {
  const cur = decodeCursor(q.cursor);
  const w = paymentsWhere(accountId, q.mode, { q: q.q, createdFrom: q.createdFrom, createdTo: q.createdTo }, cur);
  const rows = await ctx.db.all<Row>(
    `SELECT * FROM ${CHARGES} WHERE ${w.sql}${q.status ? ' AND status = ?' : ''} ORDER BY created_at DESC, id DESC LIMIT ?`,
    accountId, // the inner query's own account and mode
    q.mode,
    ...w.args,
    ...(q.status ? [q.status] : []),
    q.limit + 1,
  );
  const { page, nextCursor } = pageOf(rows, q.limit);
  return { data: page.map(toDto), nextCursor };
}
