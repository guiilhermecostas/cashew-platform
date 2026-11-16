import {
  RESERVE_LOCK_CONFIRMATION,
  type AdminListReservesQuery,
  type AdminMerchantReserveDto,
  type AdminReserveDetailDto,
  type AdminReserveDto,
  type AdminReserveLock,
  type AdminReserveRelease,
  type AdminReservePageDto,
  type ReserveTermsDto,
  type ReserveTermsUpdate,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors } from '../../lib/errors.js';
import { instantOf } from '../chargebacks/service.js';
import { RESERVE_COLUMNS, RESERVE_ID, heldOf, lockReserve, releaseFrom, type ReserveRow } from '../reserves/service.js';
import { claimStaffStep, clearStaffCodeFailures, requireStaffCode, wrongStaffCode } from './second-factor.js';
import type { StaffAuth } from './session.js';
import { ACCOUNT_ID, keyset, likeContains, pageBy } from './query.js';

interface Actor {
  ip: string | null;
  userAgent: string | null;
}

/** Reserves across every merchant, for the staff (ADR-0030): which sale each was held from, when, for whom, and what is still held. */
type Row = ReserveRow & {
  p_amount: number;
  p_fee: number;
  p_status: string;
  p_method: string;
  p_email: string | null;
  merchant_first: string | null;
  merchant_last: string | null;
  merchant_email: string | null;
  locked_at: string | null;
};
const SELECT = `SELECT r.id, r.account_id, r.payment_id, r.mode, r.currency, r.amount, r.percent_bps, r.hold_days, r.created_at, r.release_on, r.released, r.released_at,
       p.amount AS p_amount, p.fee AS p_fee, p.status AS p_status, p.method AS p_method, p.customer_email AS p_email,
       o.first_name AS merchant_first, o.last_name AS merchant_last, o.email AS merchant_email, a.reserve_locked_at AS locked_at
  FROM reserves r
  JOIN payments p ON p.id = r.payment_id
  JOIN accounts a ON a.id = r.account_id
  LEFT JOIN LATERAL (SELECT first_name, last_name, email FROM users WHERE account_id = r.account_id ORDER BY created_at, id LIMIT 1) o ON true`;

const statusOf = (r: Pick<ReserveRow, 'amount' | 'released'>) =>
  (Number(r.released) === 0 ? 'held' : Number(r.released) < Number(r.amount) ? 'partly_released' : 'released') as AdminReserveDto['status'];
const toDto = (r: Row): AdminReserveDto => ({
  id: r.id,
  accountId: r.account_id,
  merchantName: `${r.merchant_first ?? ''} ${r.merchant_last ?? ''}`.trim(),
  merchantEmail: r.merchant_email,
  paymentId: r.payment_id,
  currency: r.currency,
  saleAmount: Number(r.p_amount),
  percentBps: Number(r.percent_bps),
  amount: Number(r.amount),
  released: Number(r.released),
  held: heldOf(r),
  status: statusOf(r),
  createdAt: r.created_at,
  releaseOn: r.release_on,
  locked: !!r.locked_at,
});

export async function listAdminReserves(ctx: Ctx, q: AdminListReservesQuery): Promise<AdminReservePageDto> {
  const params: (string | number)[] = [];
  let where = "r.mode = 'live'";
  const add = (clause: string, ...v: (string | number)[]) => {
    where += ` AND ${clause}`;
    params.push(...v);
  };
  if (q.accountId) {
    if (!ACCOUNT_ID.test(q.accountId)) throw Errors.validation('Check the filters.', { accountId: 'Not a valid account id' });
    add('r.account_id = ?', q.accountId);
  }
  if (q.status === 'held') add('r.released = 0');
  if (q.status === 'partly_released') add('r.released > 0 AND r.released < r.amount');
  if (q.status === 'released') add('r.released = r.amount');
  if (q.open === true) add('r.released < r.amount');
  if (q.open === false) add('r.released = r.amount');
  if (q.currency) add('r.currency = ?', q.currency);
  if (q.from) add('r.created_at >= ?', instantOf(q.from, 'from'));
  if (q.to) add('r.created_at < ?', instantOf(q.to, 'to'));
  if (q.minAmount !== undefined) add('r.amount >= ?', q.minAmount);
  if (q.maxAmount !== undefined) add('r.amount <= ?', q.maxAmount);
  if (q.q)
    for (const term of q.q.split(/\s+/).filter(Boolean))
      add("(r.id = ? OR r.payment_id = ? OR r.account_id = ? OR lower(o.email) LIKE ? ESCAPE '\\')", term, term, term, likeContains(term));
  const filterParams = [...params];
  const filterWhere = where;
  const k = keyset(q.cursor, 'r.created_at', 'r.id', 'desc');
  where += k.clause;
  params.push(...k.params, q.limit + 1);
  const rows = await ctx.db.all<Row>(`${SELECT} WHERE ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT ?`, ...params);
  const { page, nextCursor } = pageBy(rows, q.limit, (r) => ({ at: r.created_at, id: r.id }));
  const totals = await ctx.db.all<{ currency: 'USD' | 'EUR'; held: number; n: number }>(
    `SELECT r.currency, COALESCE(SUM(r.amount - r.released), 0) AS held, COUNT(*) AS n
       FROM reserves r JOIN payments p ON p.id = r.payment_id JOIN accounts a ON a.id = r.account_id
       LEFT JOIN LATERAL (SELECT email FROM users WHERE account_id = r.account_id ORDER BY created_at, id LIMIT 1) o ON true
      WHERE ${filterWhere} AND r.released < r.amount GROUP BY r.currency ORDER BY r.currency`,
    ...filterParams,
  );
  return {
    data: page.map(toDto),
    nextCursor,
    totals: totals.map((t) => ({ currency: t.currency, held: Number(t.held), count: Number(t.n) })),
  };
}

export async function adminReserveDetail(ctx: Ctx, rawId: string): Promise<AdminReserveDetailDto> {
  if (!RESERVE_ID.test(rawId)) throw Errors.notFound('Reserve not found.');
  const r = await ctx.db.one<Row>(`${SELECT} WHERE r.id = ?`, rawId);
  if (!r) throw Errors.notFound('Reserve not found.');
  const events = await ctx.db.all<{
    id: string;
    at: string;
    kind: 'held' | 'released' | 'covered_chargeback' | 'sale_refunded';
    amount: number;
    actor_kind: 'system' | 'staff';
    chargeback_id: string | null;
    reason: string | null;
    note: string | null;
    staff_name: string | null;
  }>(
    `SELECT e.id, e.at, e.kind, e.amount, e.actor_kind, e.chargeback_id, e.reason, e.note, s.name AS staff_name
       FROM reserve_events e LEFT JOIN staff_users s ON e.actor_kind = 'staff' AND s.id = e.actor_id
      WHERE e.reserve_id = ? ORDER BY e.seq`,
    rawId,
  );
  const pay = (await ctx.db.one<{ created_at: string }>('SELECT created_at FROM payments WHERE id = ?', r.payment_id))!;
  return {
    reserve: toDto(r),
    events: events.map((e) => ({
      id: e.id,
      at: e.at,
      kind: e.kind,
      amount: Number(e.amount),
      actor: e.actor_kind,
      by: e.actor_kind === 'staff' ? e.staff_name : null,
      chargebackId: e.chargeback_id,
      note: e.note,
      reason: e.reason,
    })),
    payment: {
      id: r.payment_id,
      amount: Number(r.p_amount),
      fee: Number(r.p_fee),
      status: r.p_status,
      method: r.p_method,
      customerEmail: r.p_email,
      createdAt: pay.created_at,
    },
  };
}

// ── a merchant's terms ──────────────────────────────────────────────────────────────────────────────────────────
interface TermsRow {
  reserve_bps: number;
  reserve_hold_days: number;
  reserve_locked_at: string | null;
  reserve_lock_reason: string | null;
}
const termsOf = (a: TermsRow): ReserveTermsDto => ({
  percentBps: Number(a.reserve_bps),
  holdDays: Number(a.reserve_hold_days),
  lockedAt: a.reserve_locked_at,
  lockReason: a.reserve_lock_reason,
});
const loadTerms = async (ctx: Ctx, accountId: string): Promise<TermsRow> => {
  if (!ACCOUNT_ID.test(accountId)) throw Errors.notFound('Merchant not found.');
  const a = await ctx.db.one<TermsRow>(
    'SELECT reserve_bps, reserve_hold_days, reserve_locked_at, reserve_lock_reason FROM accounts WHERE id = ?',
    accountId,
  );
  if (!a) throw Errors.notFound('Merchant not found.');
  return a;
};

export async function merchantReserve(ctx: Ctx, accountId: string): Promise<AdminMerchantReserveDto> {
  const a = await loadTerms(ctx, accountId);
  const held = await ctx.db.all<{ currency: 'USD' | 'EUR'; held: number; n: number }>(
    "SELECT currency, COALESCE(SUM(amount - released), 0) AS held, COUNT(*) FILTER (WHERE released < amount) AS n FROM reserves WHERE account_id = ? AND mode = 'live' GROUP BY currency HAVING SUM(amount - released) > 0 ORDER BY currency",
    accountId,
  );
  const released = await ctx.db.all<{ currency: 'USD' | 'EUR'; released: number }>(
    "SELECT currency, COALESCE(SUM(released), 0) AS released FROM reserves WHERE account_id = ? AND mode = 'live' GROUP BY currency HAVING SUM(released) > 0 ORDER BY currency",
    accountId,
  );
  return {
    terms: termsOf(a),
    held: held.map((h) => ({ currency: h.currency, held: Number(h.held), reserves: Number(h.n) })),
    released: released.map((r) => ({ currency: r.currency, released: Number(r.released) })),
  };
}

/** Sets the percentage and the hold days that apply to FUTURE sales (what was already held keeps the terms of its sale). Needs the step-up. */
export async function setReserveTerms(
  ctx: Ctx,
  staffId: string,
  actor: Actor,
  accountId: string,
  u: ReserveTermsUpdate,
): Promise<AdminMerchantReserveDto> {
  await loadTerms(ctx, accountId);
  const before = termsOf(await loadTerms(ctx, accountId));
  await ctx.db.run('UPDATE accounts SET reserve_bps = ?, reserve_hold_days = ? WHERE id = ?', u.percentBps, u.holdDays, accountId);
  await ctx.audit.record(
    'admin.reserve.terms_set',
    { ...actor, accountId },
    { staffId, before: { percentBps: before.percentBps, holdDays: before.holdDays }, after: u },
  );
  return merchantReserve(ctx, accountId);
}

// ── releasing by hand ───────────────────────────────────────────────────────────────────────────────────────────
/**
 * Gives held money back to the merchant now. A FRESH, single-use authenticator code confirms it: the code is checked (the lockout counted), then spent in
 * the same transaction as the release. One reserve (all of what is held, or `amount` of it) or everything held for one merchant. A merchant whose reserve
 * was locked for fraud cannot be released by anyone.
 */
export async function releaseByStaff(
  ctx: Ctx,
  a: StaffAuth,
  actor: Actor,
  body: AdminReserveRelease,
): Promise<{ released: { currency: 'USD' | 'EUR'; amount: number }[]; reserves: number }> {
  const target = body.reserveId ?? body.accountId!;
  if (body.reserveId ? !RESERVE_ID.test(body.reserveId) : !ACCOUNT_ID.test(target)) throw Errors.notFound('Not found.');
  // An unknown merchant or reserve is "not found" before anything is spent or checked (the code is not used up on a request that cannot succeed).
  if (body.reserveId) {
    if (!(await ctx.db.one('SELECT 1 FROM reserves WHERE id = ?', body.reserveId))) throw Errors.notFound('Reserve not found.');
  } else await loadTerms(ctx, target);
  const step = await requireStaffCode(ctx, a.staff, body.totpCode, () =>
    ctx.audit.record('admin.reserve.code_failed', actor, { staffId: a.staff.id, action: 'release' }),
  );
  const note = body.note?.trim() || null;
  const out = new Map<'USD' | 'EUR', number>();
  let count = 0;
  await ctx.db.tx(async () => {
    if (!(await claimStaffStep(ctx, a.staff.id, step))) throw wrongStaffCode();
    const ids: string[] = body.reserveId
      ? [body.reserveId]
      : (
          await ctx.db.all<{ id: string }>(
            "SELECT id FROM reserves WHERE account_id = ? AND mode = 'live' AND released < amount ORDER BY created_at, id",
            target,
          )
        ).map((r) => r.id);
    if (ids.length === 0) throw Errors.conflict('Nothing is held for this merchant.');
    const accountId = body.reserveId
      ? (await ctx.db.one<{ account_id: string }>('SELECT account_id FROM reserves WHERE id = ?', body.reserveId))?.account_id
      : target;
    if (!accountId) throw Errors.notFound('Reserve not found.');
    const lock = await ctx.db.one<{ reserve_locked_at: string | null }>(
      'SELECT reserve_locked_at FROM accounts WHERE id = ? FOR UPDATE',
      accountId,
    );
    if (lock?.reserve_locked_at)
      throw new AppError('conflict', 'This merchant’s reserve is locked permanently: nothing can be released.', 409);
    for (const id of ids) {
      const r = await lockReserve(ctx, id);
      if (!r) throw Errors.notFound('Reserve not found.');
      if (!(heldOf(r) > 0)) {
        if (body.reserveId) throw Errors.conflict('Nothing is held from this sale any more.');
        continue;
      }
      if (body.amount !== undefined && body.amount > heldOf(r))
        throw Errors.validation('That is more than is held.', { amount: `At most ${heldOf(r)} is held` });
      const gave = await releaseFrom(
        ctx,
        r,
        body.amount ?? heldOf(r),
        { actor: { kind: 'staff', staffId: a.staff.id }, audit: actor },
        'manual',
        { note },
      );
      if (gave > 0) {
        out.set(r.currency, (out.get(r.currency) ?? 0) + gave);
        count++;
      }
    }
  });
  await clearStaffCodeFailures(ctx, a.staff);
  return { released: [...out].map(([currency, amount]) => ({ currency, amount })), reserves: count };
}

/** Fraud: this merchant's reserve is blocked for good. What is held stays held, nothing more is ever released (the database refuses it), and the reason is recorded. */
export async function lockMerchantReserve(
  ctx: Ctx,
  a: StaffAuth,
  actor: Actor,
  accountId: string,
  body: AdminReserveLock,
): Promise<AdminMerchantReserveDto> {
  await loadTerms(ctx, accountId);
  if (body.confirm.trim() !== RESERVE_LOCK_CONFIRMATION)
    throw Errors.validation(`Type ${RESERVE_LOCK_CONFIRMATION} to lock the reserve for good.`, {
      confirm: `Type ${RESERVE_LOCK_CONFIRMATION}`,
    });
  const step = await requireStaffCode(ctx, a.staff, body.totpCode, () =>
    ctx.audit.record('admin.reserve.code_failed', actor, { staffId: a.staff.id, action: 'lock' }),
  );
  await ctx.db.tx(async () => {
    if (!(await claimStaffStep(ctx, a.staff.id, step))) throw wrongStaffCode();
    const cur = await ctx.db.one<{ reserve_locked_at: string | null }>(
      'SELECT reserve_locked_at FROM accounts WHERE id = ? FOR UPDATE',
      accountId,
    );
    if (cur?.reserve_locked_at) throw Errors.conflict('This reserve is already locked.');
    await ctx.db.run(
      'UPDATE accounts SET reserve_locked_at = ?, reserve_locked_by = ?, reserve_lock_reason = ? WHERE id = ?',
      new Date().toISOString(),
      a.staff.id,
      body.reason.trim(),
      accountId,
    );
    await ctx.audit.record('admin.reserve.locked', { ...actor, accountId }, { staffId: a.staff.id }); // the reason is stored on the account, never in the audit trail
  });
  await clearStaffCodeFailures(ctx, a.staff);
  return merchantReserve(ctx, accountId);
}

export { RESERVE_COLUMNS };
