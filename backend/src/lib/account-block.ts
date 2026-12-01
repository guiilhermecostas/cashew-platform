import { ACCOUNT_BLOCKED_MESSAGE } from '@cashew/shared';
import type { Db } from '../db/client.js';
import { AppError } from './errors.js';
import { faceHoldError } from './face-hold.js';

/**
 * Blocked merchant accounts (ADR-0016). ONE error and ONE pair of guards, used by every surface that a block must stop:
 *  - `assertNotBlocked(row)` for a row that is already in hand (the signed-in account of a request): free, and as fresh as the request.
 *  - `assertAccountActive(db, id, { lock, moneyOut })` inside a service that decides about money (`moneyOut` adds the face-verification hold, ADR-0036): it reads the column from the database, and with
 *    `lock: true` takes the account row's lock (SELECT … FOR UPDATE), so it queues behind a block in progress and a block that commits afterwards
 *    cannot be overtaken by the work that was already past its check.
 * The message is the same everywhere and never contains the internal reason.
 */
export const accountBlocked = (): AppError => new AppError('account_blocked', ACCOUNT_BLOCKED_MESSAGE, 403);

export function assertNotBlocked(account: { blocked_at: string | null }): void {
  if (account.blocked_at) throw accountBlocked();
}

export async function isAccountBlocked(db: Db, accountId: string): Promise<boolean> {
  return !!(await db.one<{ blocked_at: string | null }>('SELECT blocked_at FROM accounts WHERE id = ?', accountId))?.blocked_at;
}

export async function assertAccountActive(db: Db, accountId: string, opts: { lock?: boolean; moneyOut?: boolean } = {}): Promise<void> {
  const row = await db.one<{ blocked_at: string | null; face_hold_at: string | null }>(
    `SELECT blocked_at, face_hold_at FROM accounts WHERE id = ?${opts.lock ? ' FOR UPDATE' : ''}`,
    accountId,
  );
  if (row?.blocked_at) throw accountBlocked();
  // `moneyOut`: the work sends money out of the account (a withdrawal, a Pix payment, a change of where it goes): a pending face verification stops it too (ADR-0036).
  if (opts.moneyOut && row?.face_hold_at) throw faceHoldError();
}
