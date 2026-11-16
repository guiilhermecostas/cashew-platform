import { RESERVE_LIMITS, type Currency, type Mode } from '@cashew/shared';
import type { AuditActor } from '../../lib/audit.js';
import type { Ctx } from '../../lib/context.js';
import { Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { addLedgerEntry, DAY_MS } from '../payments/ledger.js';

/**
 * The rolling reserve, "retenção por venda" (ADR-0030). The rules, in one place:
 *  - it applies to LIVE sales only, from the merchant's percentage at the moment of the sale (0 % unless staff set one), taken on the TICKET (the amount
 *    of the sale) after the standard fees have been written, and never more than what is left of the sale after the fee;
 *  - it is a debit in the ledger dated like the sale's own entries, so it never counts as available; the total still held is what the merchant sees;
 *  - it is given back (a credit in the ledger, `reserve_release`) on schedule after the merchant's hold days (never more than 90), by staff on request,
 *    when the sale is refunded in full, or to COVER a chargeback that was lost; never for a merchant whose reserve staff locked for fraud, and never
 *    while the sale has an open chargeback;
 *  - every step is in the append-only history and in the audit trail, with the facts and never a note's text.
 * The database enforces the arithmetic (migration 0018): exact amounts, one reserve per sale, never more released than held, nothing for a locked merchant.
 */
export interface ReserveRow {
  id: string;
  account_id: string;
  payment_id: string;
  mode: Mode;
  currency: Currency;
  amount: number;
  percent_bps: number;
  hold_days: number;
  created_at: string;
  release_on: string;
  released: number;
  released_at: string | null;
}
export const RESERVE_COLUMNS =
  'id, account_id, payment_id, mode, currency, amount, percent_bps, hold_days, created_at, release_on, released, released_at';
export const RESERVE_ID = /^rsv_[A-Za-z0-9_-]{16,40}$/;
export const heldOf = (r: Pick<ReserveRow, 'amount' | 'released'>): number => Number(r.amount) - Number(r.released);

/** What is held from one sale: `percent` of the ticket, capped at what the fee leaves, whole minor units (never less than nothing, never more than the sale). */
export function reserveAmount(sale: number, fee: number, bps: number): number {
  if (!(bps > 0) || !(sale > 0)) return 0;
  return Math.max(0, Math.min(Math.round((sale * Math.min(bps, RESERVE_LIMITS.maxBps)) / 10_000), sale - Math.max(0, fee)));
}

export type ReserveActor = { kind: 'system' } | { kind: 'staff'; staffId: string };
export type ReleaseReason = 'scheduled' | 'manual' | 'chargeback_lost' | 'sale_refunded';
const eventKind = (reason: ReleaseReason) =>
  reason === 'chargeback_lost' ? 'covered_chargeback' : reason === 'sale_refunded' ? 'sale_refunded' : 'released';

async function addEvent(
  ctx: Ctx,
  reserveId: string,
  e: {
    kind: 'held' | 'released' | 'covered_chargeback' | 'sale_refunded';
    amount: number;
    actor: ReserveActor;
    reason?: ReleaseReason;
    chargebackId?: string;
    note?: string | null;
    at: Date;
  },
): Promise<void> {
  await ctx.db.run(
    'INSERT INTO reserve_events (id, reserve_id, at, kind, amount, actor_kind, actor_id, chargeback_id, reason, note) VALUES (?,?,?,?,?,?,?,?,?,?)',
    newId('rse'),
    reserveId,
    e.at.toISOString(),
    e.kind,
    e.amount,
    e.actor.kind,
    e.actor.kind === 'staff' ? e.actor.staffId : null,
    e.chargebackId ?? null,
    e.reason ?? null,
    e.note ?? null,
  );
}

// ── holding ─────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Holds back the merchant's percentage of a sale. Call INSIDE the transaction that books the sale, right after its fee entry, with the same
 * `availableOn` as the sale's own ledger entries. Returns what was held (0 when the merchant has no reserve, or the sale is not live).
 */
export async function holdSaleReserve(
  ctx: Ctx,
  s: { accountId: string; mode: Mode; currency: Currency; paymentId: string; amount: number; fee: number; at: Date; availableOn: Date },
): Promise<number> {
  if (s.mode !== 'live') return 0;
  const a = await ctx.db.one<{ reserve_bps: number; reserve_hold_days: number }>(
    'SELECT reserve_bps, reserve_hold_days FROM accounts WHERE id = ?',
    s.accountId,
  );
  if (!a || Number(a.reserve_bps) <= 0) return 0;
  const amount = reserveAmount(s.amount, s.fee, Number(a.reserve_bps));
  if (amount < 1) return 0;
  const id = newId('rsv');
  await ctx.db.run(
    'INSERT INTO reserves (id, account_id, payment_id, mode, currency, amount, percent_bps, hold_days, created_at, release_on) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id,
    s.accountId,
    s.paymentId,
    s.mode,
    s.currency,
    amount,
    Number(a.reserve_bps),
    Number(a.reserve_hold_days),
    s.at.toISOString(),
    new Date(s.at.getTime() + Number(a.reserve_hold_days) * DAY_MS).toISOString(),
  );
  await addLedgerEntry(ctx.db, {
    accountId: s.accountId,
    mode: s.mode,
    currency: s.currency,
    amount: -amount,
    type: 'reserve',
    refId: id,
    availableOn: s.availableOn,
    createdAt: s.at,
  });
  await addEvent(ctx, id, { kind: 'held', amount, actor: { kind: 'system' }, at: s.at });
  await ctx.audit.record(
    'reserve.held',
    { accountId: s.accountId },
    { reserveId: id, paymentId: s.paymentId, currency: s.currency, sale: s.amount, fee: s.fee, percentBps: Number(a.reserve_bps), amount },
  );
  return amount;
}

// ── releasing ───────────────────────────────────────────────────────────────────────────────────────────────────
async function isLocked(ctx: Ctx, accountId: string): Promise<boolean> {
  const a = await ctx.db.one<{ reserve_locked_at: string | null }>('SELECT reserve_locked_at FROM accounts WHERE id = ?', accountId);
  return !!a?.reserve_locked_at;
}

/**
 * Gives back up to `amount` of one reserve (the row must be locked FOR UPDATE by the caller, inside a transaction). Returns what was released.
 * A locked merchant's reserve releases nothing, whoever asks.
 */
export async function releaseFrom(
  ctx: Ctx,
  r: ReserveRow,
  amount: number,
  by: { actor: ReserveActor; audit: AuditActor },
  reason: ReleaseReason,
  extra: { chargebackId?: string; note?: string | null; now?: Date } = {},
): Promise<number> {
  const now = extra.now ?? new Date();
  const give = Math.min(amount, heldOf(r));
  if (!(give > 0)) return 0;
  if (await isLocked(ctx, r.account_id)) return 0;
  await addLedgerEntry(ctx.db, {
    accountId: r.account_id,
    mode: r.mode,
    currency: r.currency,
    amount: give,
    type: 'reserve_release',
    refId: r.id,
    availableOn: now,
    createdAt: now,
  });
  await ctx.db.run('UPDATE reserves SET released = released + ?, released_at = ? WHERE id = ?', give, now.toISOString(), r.id);
  await addEvent(ctx, r.id, {
    kind: eventKind(reason),
    amount: give,
    actor: by.actor,
    reason,
    ...(extra.chargebackId ? { chargebackId: extra.chargebackId } : {}),
    note: extra.note ?? null,
    at: now,
  });
  await ctx.audit.record(
    by.actor.kind === 'staff' ? 'admin.reserve.released' : 'reserve.released',
    { ...by.audit, accountId: r.account_id },
    {
      reserveId: r.id,
      paymentId: r.payment_id,
      currency: r.currency,
      amount: give,
      reason,
      ...(extra.chargebackId ? { chargebackId: extra.chargebackId } : {}),
    },
  );
  return give;
}

export const lockReserve = (ctx: Ctx, id: string) =>
  ctx.db.one<ReserveRow>(`SELECT ${RESERVE_COLUMNS} FROM reserves WHERE id = ? FOR UPDATE`, id);

/**
 * The scheduled release: every reserve whose release date has come, whose merchant is not locked and whose sale has no open chargeback, gives back what is
 * still held. Bounded per run and safe to run on several instances at once (each reserve is locked and re-read). Returns how many were released.
 */
export async function releaseDueReserves(ctx: Ctx, now: Date = new Date(), batch = 200): Promise<number> {
  const due = await ctx.db.all<{ id: string }>(
    `SELECT r.id FROM reserves r JOIN accounts a ON a.id = r.account_id
      WHERE r.released < r.amount AND r.release_on <= ? AND a.reserve_locked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM chargebacks c WHERE c.payment_id = r.payment_id AND c.status IN ('needs_response','under_review'))
      ORDER BY r.release_on, r.id LIMIT ?`,
    now.toISOString(),
    batch,
  );
  let n = 0;
  for (const { id } of due)
    n += await ctx.db.tx(async () => {
      const r = await lockReserve(ctx, id);
      if (!r || !(heldOf(r) > 0) || Date.parse(r.release_on) > now.getTime()) return 0;
      const open = await ctx.db.one(
        "SELECT 1 FROM chargebacks WHERE payment_id = ? AND status IN ('needs_response','under_review')",
        r.payment_id,
      );
      if (open) return 0;
      return (await releaseFrom(ctx, r, heldOf(r), { actor: { kind: 'system' }, audit: {} }, 'scheduled', { now })) > 0 ? 1 : 0;
    });
  return n;
}

/** A sale refunded in full no longer needs its reserve: what is still held is given back. (Inside the refund's transaction.) */
export async function releaseOnFullRefund(ctx: Ctx, paymentId: string): Promise<void> {
  const r = await ctx.db.one<{ id: string }>('SELECT id FROM reserves WHERE payment_id = ? AND released < amount', paymentId);
  if (!r) return;
  const row = await lockReserve(ctx, r.id);
  if (row && heldOf(row) > 0) await releaseFrom(ctx, row, heldOf(row), { actor: { kind: 'system' }, audit: {} }, 'sale_refunded');
}

/**
 * A chargeback was LOST: the merchant's reserve pays for it, oldest first, up to the amount of the chargeback and no more than what is held. The debit
 * of the chargeback stays; the reserve's money returns to the balance to meet it. (Inside the decision's transaction.) A locked reserve covers nothing.
 */
export async function coverChargebackLoss(
  ctx: Ctx,
  c: { id: string; account_id: string; mode: Mode; currency: Currency; amount: number },
  now = new Date(),
): Promise<number> {
  if (await isLocked(ctx, c.account_id)) return 0;
  const rows = await ctx.db.all<{ id: string }>(
    'SELECT id FROM reserves WHERE account_id = ? AND mode = ? AND currency = ? AND released < amount ORDER BY created_at, id',
    c.account_id,
    c.mode,
    c.currency,
  );
  let need = Number(c.amount);
  let covered = 0;
  for (const { id } of rows) {
    if (need <= 0) break;
    const r = await lockReserve(ctx, id);
    if (!r) continue;
    const gave = await releaseFrom(ctx, r, need, { actor: { kind: 'system' }, audit: {} }, 'chargeback_lost', { chargebackId: c.id, now });
    need -= gave;
    covered += gave;
  }
  return covered;
}

// ── reading (merchant): only the total held, per currency ───────────────────────────────────────────────────────
export async function retainedSummary(ctx: Ctx, accountId: string): Promise<{ currency: Currency; retained: number }[]> {
  const rows = await ctx.db.all<{ currency: Currency; retained: number }>(
    "SELECT currency, COALESCE(SUM(amount - released), 0) AS retained FROM reserves WHERE account_id = ? AND mode = 'live' GROUP BY currency HAVING SUM(amount - released) > 0 ORDER BY currency",
    accountId,
  );
  return rows.map((r) => ({ currency: r.currency, retained: Number(r.retained) }));
}

export { Errors };
