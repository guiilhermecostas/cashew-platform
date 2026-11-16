import { CURRENCIES, type BalanceDto, type Currency, type Mode } from '@cashew/shared';
import type { Db } from '../../db/client.js';

export const SETTLEMENT_DAYS = 2;
export const DAY_MS = 86_400_000;
/** Live funds settle after SETTLEMENT_DAYS; the sandbox settles after 2 minutes so the whole flow (balance → payout) can be tried right away. */
export const settlementMs = (mode: 'test' | 'live') => (mode === 'test' ? 2 * 60_000 : SETTLEMENT_DAYS * DAY_MS);

/**
 * Balances are ALWAYS derived from the append-only ledger: available = entries already settled, pending = entries settling later.
 * There is no mutable balance column anywhere, so balances cannot drift from the history that explains them.
 */
export async function balancesFor(db: Db, accountId: string, mode: Mode, at: Date = new Date()): Promise<BalanceDto[]> {
  const now = at.toISOString();
  const rows = await db.all<{ currency: Currency; available: number; pending: number }>(
    `SELECT currency,
            COALESCE(SUM(CASE WHEN available_on <= ? THEN amount ELSE 0 END), 0) AS available,
            COALESCE(SUM(CASE WHEN available_on >  ? THEN amount ELSE 0 END), 0) AS pending
       FROM ledger_entries WHERE account_id = ? AND mode = ? GROUP BY currency`,
    now,
    now,
    accountId,
    mode,
  );
  return CURRENCIES.map((currency) => {
    const r = rows.find((x) => x.currency === currency);
    return { currency, available: Number(r?.available ?? 0), pending: Number(r?.pending ?? 0) };
  });
}

export async function availableBalance(db: Db, accountId: string, mode: Mode, currency: Currency, at: Date = new Date()): Promise<number> {
  return (await balancesFor(db, accountId, mode, at)).find((b) => b.currency === currency)!.available;
}

export async function addLedgerEntry(
  db: Db,
  e: {
    accountId: string;
    mode: Mode;
    currency: Currency;
    amount: number;
    type: 'payment' | 'fee' | 'refund' | 'payout' | 'adjustment' | 'chargeback' | 'chargeback_reversal' | 'reserve' | 'reserve_release';
    refId: string;
    availableOn: Date;
    createdAt: Date;
  },
): Promise<void> {
  await db.run(
    'INSERT INTO ledger_entries (account_id, mode, currency, amount, type, ref_id, available_on, created_at) VALUES (?,?,?,?,?,?,?,?)',
    e.accountId,
    e.mode,
    e.currency,
    e.amount,
    e.type,
    e.refId,
    e.availableOn.toISOString(),
    e.createdAt.toISOString(),
  );
}
