import {
  CHARGEBACK_LIMITS,
  type AdminChargebackDetailDto,
  type AdminChargebackDto,
  type AdminChargebackRegister,
  type AdminListChargebacksQuery,
  type Currency,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { Errors } from '../../lib/errors.js';
import { DAY_MS } from '../payments/ledger.js';
import { CHARGEBACK_ID, instantOf, openChargeback, type Actor } from '../chargebacks/service.js';
import { toAdminDto, toChargebackDto, parseData, type AdminRow, type EventRow } from '../chargebacks/dto.js';
import { ACCOUNT_ID, keyset, likeContains, pageBy } from './query.js';

/**
 * Chargebacks across every merchant, for the staff (ADR-0029): who each one belongs to, what the merchant answered, and the signals that help tell a
 * fraud from a misunderstanding. Read-only here; the actions are in the chargebacks service (and audited there).
 */
const SELECT_ADMIN = `SELECT c.id, c.account_id, c.payment_id, c.mode, c.currency, c.amount, c.reason, c.source, c.provider, c.provider_ref, c.status, c.opened_at,
       c.respond_by, c.response_kind, c.response_text, c.responded_at, c.responded_by, c.resolved_at, c.resolved_by, c.registered_by,
       p.amount AS p_amount, p.currency AS p_currency, p.method AS p_method, p.card_brand AS p_card_brand, p.customer_email AS p_customer_email,
       p.description AS p_description, p.created_at AS p_created_at,
       ru.first_name AS responder_first, ru.last_name AS responder_last,
       o.first_name AS merchant_first, o.last_name AS merchant_last, o.email AS merchant_email, rs.name AS registered_name
  FROM chargebacks c
  JOIN payments p ON p.id = c.payment_id
  LEFT JOIN users ru ON ru.id = c.responded_by
  LEFT JOIN LATERAL (SELECT first_name, last_name, email FROM users WHERE account_id = c.account_id ORDER BY created_at, id LIMIT 1) o ON true
  LEFT JOIN staff_users rs ON rs.id = c.registered_by`;

export async function listAdminChargebacks(ctx: Ctx, q: AdminListChargebacksQuery) {
  const params: (string | number)[] = [q.mode];
  let where = 'c.mode = ?';
  const add = (clause: string, ...v: (string | number)[]) => {
    where += ` AND ${clause}`;
    params.push(...v);
  };
  const now = new Date().toISOString();
  if (q.status) add('c.status = ?', q.status);
  if (q.reason) add('c.reason = ?', q.reason);
  if (q.currency) add('c.currency = ?', q.currency);
  if (q.source) add('c.source = ?', q.source);
  if (q.openedFrom) add('c.opened_at >= ?', instantOf(q.openedFrom, 'openedFrom'));
  if (q.openedTo) add('c.opened_at < ?', instantOf(q.openedTo, 'openedTo'));
  if (q.minAmount !== undefined) add('c.amount >= ?', q.minAmount);
  if (q.maxAmount !== undefined) add('c.amount <= ?', q.maxAmount);
  if (q.overdue === true) add("c.status = 'needs_response' AND c.respond_by <= ?", now);
  if (q.overdue === false) add("NOT (c.status = 'needs_response' AND c.respond_by <= ?)", now);
  if (q.answered === true) add('c.response_kind IS NOT NULL');
  if (q.answered === false) add('c.response_kind IS NULL');
  if (q.accountId) {
    if (!ACCOUNT_ID.test(q.accountId)) throw Errors.validation('Check the filters.', { accountId: 'Not a valid account id' });
    add('c.account_id = ?', q.accountId);
  }
  if (q.q) {
    // Every word must match something: an id, the customer's e-mail or the merchant's e-mail (a `%` or `_` typed by the person is matched literally).
    for (const term of q.q.split(/\s+/).filter(Boolean)) {
      where +=
        " AND (c.id = ? OR c.payment_id = ? OR c.account_id = ? OR lower(p.customer_email) LIKE ? ESCAPE '\\' OR lower(o.email) LIKE ? ESCAPE '\\')";
      params.push(term, term, term, likeContains(term), likeContains(term));
    }
  }
  const k = keyset(q.cursor, 'c.opened_at', 'c.id', 'desc');
  where += k.clause;
  params.push(...k.params, q.limit + 1);
  const rows = await ctx.db.all<AdminRow>(`${SELECT_ADMIN} WHERE ${where} ORDER BY c.opened_at DESC, c.id DESC LIMIT ?`, ...params);
  const { page, nextCursor } = pageBy(rows, q.limit, (r) => ({ at: r.opened_at, id: r.id }));
  const t = Date.now();
  const data: AdminChargebackDto[] = page.map((r) => toAdminDto(r, t));
  return { data, nextCursor };
}

export async function adminChargebackDetail(ctx: Ctx, rawId: string): Promise<AdminChargebackDetailDto> {
  if (!CHARGEBACK_ID.test(rawId)) throw Errors.notFound('Chargeback not found.');
  const r = await ctx.db.one<AdminRow>(`${SELECT_ADMIN} WHERE c.id = ?`, rawId);
  if (!r) throw Errors.notFound('Chargeback not found.');
  const events = await ctx.db.all<EventRow & { staff_name: string | null }>(
    `SELECT e.id, e.at, e.type, e.visibility, e.actor_kind, e.actor_id, e.data, e.note, s.name AS staff_name
       FROM chargeback_events e LEFT JOIN staff_users s ON e.actor_kind = 'staff' AND s.id = e.actor_id
      WHERE e.chargeback_id = ? ORDER BY e.seq`,
    rawId,
  );
  const pay = (await ctx.db.one<{ fee: number; net: number; status: string }>(
    'SELECT fee, net, status FROM payments WHERE id = ?',
    r.payment_id,
  ))!;
  const since = new Date(Date.now() - CHARGEBACK_LIMITS.statsWindowDays * DAY_MS).toISOString();
  const now = new Date().toISOString();

  const account = await ctx.db.one<{ kyc_status: string }>('SELECT kyc_status FROM accounts WHERE id = ?', r.account_id);
  const payments90d = Number(
    (await ctx.db.one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM payments WHERE account_id = ? AND mode = ? AND status IN ('succeeded','refunded') AND created_at >= ?",
      r.account_id,
      r.mode,
      since,
    ))!.n,
  );
  const mine = await ctx.db.all<{ currency: Currency; n: number; amount: number }>(
    'SELECT currency, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM chargebacks WHERE account_id = ? AND mode = ? AND opened_at >= ? GROUP BY currency',
    r.account_id,
    r.mode,
    since,
  );
  const chargebacks90d = mine.reduce((a, x) => a + Number(x.n), 0);
  const open = (await ctx.db.one<{ needs: number; overdue: number }>(
    "SELECT COUNT(*) FILTER (WHERE status = 'needs_response') AS needs, COUNT(*) FILTER (WHERE status = 'needs_response' AND respond_by <= ?) AS overdue FROM chargebacks WHERE account_id = ? AND mode = ?",
    now,
    r.account_id,
    r.mode,
  ))!;
  // The same customer e-mail across the whole platform, in the same mode: a card tester or a fraud ring shows up here.
  let customer = { payments: 0, chargebacks: 0, merchants: 0 };
  if (r.p_customer_email) {
    const c = (await ctx.db.one<{ payments: number; chargebacks: number; merchants: number }>(
      `SELECT COUNT(*) FILTER (WHERE p.status IN ('succeeded','refunded')) AS payments,
              COUNT(cb.id) AS chargebacks,
              COUNT(DISTINCT p.account_id) FILTER (WHERE p.status IN ('succeeded','refunded')) AS merchants
         FROM payments p LEFT JOIN chargebacks cb ON cb.payment_id = p.id
        WHERE lower(p.customer_email) = lower(?) AND p.mode = ?`,
      r.p_customer_email,
      r.mode,
    ))!;
    customer = { payments: Number(c.payments), chargebacks: Number(c.chargebacks), merchants: Number(c.merchants) };
  }
  const detail = toChargebackDto(r);
  return {
    chargeback: toAdminDto(r),
    events: events.map((e) => ({
      id: e.id,
      at: e.at,
      type: e.type,
      actor: e.actor_kind,
      data: parseData(e.data),
      visibility: e.visibility,
      by: e.actor_kind === 'staff' ? (e.staff_name ?? null) : null,
      note: e.note,
    })),
    payment: { ...detail.payment, fee: Number(pay.fee), net: Number(pay.net), status: pay.status },
    signals: {
      merchant: {
        kycStatus: account?.kyc_status ?? 'unknown',
        payments90d,
        chargebacks90d,
        rateBps: payments90d > 0 ? Math.round((chargebacks90d * 10_000) / payments90d) : 0,
        disputed90d: mine.map((x) => ({ currency: x.currency, amount: Number(x.amount) })),
        openNeedingResponse: Number(open.needs),
        overdue: Number(open.overdue),
      },
      customer,
    },
  };
}

/** Staff register a chargeback the provider reported outside the webhook (or one the provider cannot send). The payment decides the account and the mode. */
export async function registerChargeback(ctx: Ctx, staffId: string, actor: Actor, body: AdminChargebackRegister): Promise<string> {
  const p = await ctx.db.one<{ account_id: string; mode: 'test' | 'live' }>(
    'SELECT account_id, mode FROM payments WHERE id = ?',
    body.paymentId,
  );
  if (!p) throw Errors.notFound('Payment not found.');
  const { row } = await openChargeback(ctx, {
    accountId: p.account_id,
    paymentId: body.paymentId,
    mode: p.mode,
    reason: body.reason,
    amount: body.amount,
    source: 'staff',
    registeredBy: staffId,
    note: body.note?.trim() || null,
    actor,
  });
  return row.id;
}
