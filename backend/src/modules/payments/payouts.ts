import type { Currency, Mode, PayoutDto } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { DAY_MS, addLedgerEntry, availableBalance } from './ledger.js';
import { decodeCursor, pageOf } from './cursor.js';
import { emitPayoutEvent } from '../webhooks/events.js';

export const TEST_DESTINATION = 'Test bank •••• 6789';

interface PayoutRow {
  id: string;
  account_id: string;
  mode: Mode;
  currency: Currency;
  amount: number;
  status: PayoutDto['status'];
  bank_account_id: string | null;
  destination_label: string;
  arrival_date: string;
  failure_reason: string | null;
  created_at: string;
}
const toDto = (r: PayoutRow): PayoutDto => ({
  id: r.id,
  mode: r.mode,
  currency: r.currency,
  amount: Number(r.amount),
  status: r.status,
  destination: r.destination_label,
  arrivalDate: r.arrival_date,
  createdAt: r.created_at,
  failureReason: r.failure_reason,
});

export interface NewPayout {
  accountId: string;
  mode: Mode;
  currency: Currency;
  amount: number;
  destination: string;
  bankAccountId: string | null;
  at?: Date;
}

/**
 * Creates a payout. The balance check and BOTH inserts happen inside one transaction that first LOCKS the owning accounts row
 * (SELECT … FOR UPDATE): concurrent payouts of one account queue up, so each one reads the balance left by the previous one and two
 * requests can never spend the same funds. Other accounts are not affected (the lock is per account).
 */
export async function createPayout(ctx: Ctx, p: NewPayout): Promise<PayoutDto> {
  return ctx.db.tx(async () => {
    await ctx.db.run('SELECT id FROM accounts WHERE id = ? FOR UPDATE', p.accountId);
    // The instant is taken AFTER the lock and never earlier than the last debit of this balance (payout or refund): the debit of the payout that
    // ran just before counts as available at OUR instant - even with a few milliseconds of clock difference between two API instances - so a
    // payout can never be admitted against funds that an earlier, concurrent one already spent.
    let at = p.at ?? new Date();
    if (!p.at) {
      const last = await ctx.db.one<{ t: string | null }>(
        "SELECT MAX(available_on) AS t FROM ledger_entries WHERE account_id = ? AND mode = ? AND currency = ? AND type IN ('payout','refund')",
        p.accountId,
        p.mode,
        p.currency,
      );
      if (last?.t && Date.parse(last.t) > at.getTime()) at = new Date(last.t);
    }
    const row: PayoutRow = {
      id: newId('po'),
      account_id: p.accountId,
      mode: p.mode,
      currency: p.currency,
      amount: p.amount,
      status: 'pending',
      bank_account_id: p.bankAccountId,
      destination_label: p.destination,
      failure_reason: null,
      created_at: at.toISOString(),
      // test payouts "arrive" within minutes; live payouts follow the T+2 settlement schedule
      arrival_date: new Date(at.getTime() + (p.mode === 'live' ? 2 * DAY_MS : 90_000)).toISOString(),
    };
    if ((await availableBalance(ctx.db, p.accountId, p.mode, p.currency, at)) < p.amount)
      throw new AppError('insufficient_funds', 'Your available balance is too low for this payout.', 409);
    await ctx.db.run(
      'INSERT INTO payouts (id, account_id, mode, currency, amount, status, bank_account_id, destination_label, arrival_date, failure_reason, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      row.id,
      row.account_id,
      row.mode,
      row.currency,
      row.amount,
      row.status,
      row.bank_account_id,
      row.destination_label,
      row.arrival_date,
      row.failure_reason,
      row.created_at,
    );
    await addLedgerEntry(ctx.db, {
      accountId: p.accountId,
      mode: p.mode,
      currency: p.currency,
      amount: -p.amount,
      type: 'payout',
      refId: row.id,
      availableOn: at,
      createdAt: at,
    });
    return toDto(row);
  });
}

/** Status is a pure function of elapsed time; it is persisted lazily whenever payouts are read. */
export function payoutStatusAt(p: Pick<PayoutRow, 'mode' | 'created_at' | 'arrival_date'>, nowMs: number): PayoutDto['status'] {
  const age = nowMs - Date.parse(p.created_at);
  if (p.mode === 'test') return age < 20_000 ? 'pending' : age < 90_000 ? 'in_transit' : 'paid';
  if (nowMs >= Date.parse(p.arrival_date)) return 'paid';
  return age < DAY_MS ? 'pending' : 'in_transit';
}

/** Persists a payout's status change. Reaching `paid` / `failed` announces it (webhook outbox) in the same transaction, exactly once. */
async function advancePayout(ctx: Ctx, p: PayoutRow, now: Date): Promise<void> {
  const next = payoutStatusAt(p, now.getTime());
  if (next === p.status) return;
  await ctx.db.tx(async () => {
    const r = await ctx.db.run(
      'UPDATE payouts SET status = ? WHERE id = ? AND account_id = ? AND status = ?',
      next,
      p.id,
      p.account_id,
      p.status,
    );
    if (r.changes === 1 && (next === 'paid' || next === 'failed'))
      await emitPayoutEvent(ctx, next === 'paid' ? 'payout.paid' : 'payout.failed', p.account_id, toDto({ ...p, status: next }));
  });
}

export async function syncPayoutStatuses(ctx: Ctx, accountId: string, now: Date = new Date()): Promise<void> {
  const open = await ctx.db.all<PayoutRow>("SELECT * FROM payouts WHERE account_id = ? AND status IN ('pending','in_transit')", accountId);
  for (const p of open) await advancePayout(ctx, p, now);
}

/** Every account's open payouts (background sweep): without it `payout.paid` would only fire when somebody happened to open the payouts page. */
export async function syncOpenPayouts(ctx: Ctx, now: Date = new Date()): Promise<void> {
  for (const p of await ctx.db.all<PayoutRow>(
    "SELECT * FROM payouts WHERE status IN ('pending','in_transit') ORDER BY created_at ASC LIMIT 500",
  ))
    await advancePayout(ctx, p, now);
}

export async function listPayouts(ctx: Ctx, accountId: string, q: { mode: Mode; limit: number; cursor?: string }) {
  await syncPayoutStatuses(ctx, accountId);
  const cur = decodeCursor(q.cursor);
  const rows = await ctx.db.all<PayoutRow>(
    `SELECT * FROM payouts WHERE account_id = ? AND mode = ?${cur ? ' AND (created_at < ? OR (created_at = ? AND id < ?))' : ''} ORDER BY created_at DESC, id DESC LIMIT ?`,
    accountId,
    q.mode,
    ...(cur ? [cur.at, cur.at, cur.id] : []),
    q.limit + 1,
  );
  const { page, nextCursor } = pageOf(rows, q.limit);
  return { data: page.map(toDto), nextCursor };
}
