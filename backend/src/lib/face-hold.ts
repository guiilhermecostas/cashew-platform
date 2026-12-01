import { FACE_HOLD_MESSAGE } from '@cashew/shared';
import type { Db } from '../db/client.js';
import { AppError } from './errors.js';

/**
 * The face-verification hold of an approved account (ADR-0036): while `accounts.face_hold_at` is set, money cannot LEAVE the account. Receiving payments,
 * refunds, signing in and reading everything keep working. ONE error and ONE pair of guards, like ./account-block.ts, used by every surface that sends money
 * out (withdrawals, Pix withdrawals and PIX OUT, changes of payout accounts, the staff desk starting or paying a withdrawal):
 *  - `assertNoFaceHold(row)` for a row that is already in hand (the signed-in account of a request): free, and as fresh as the request.
 *  - `assertMayPayOut(db, id, { lock })` inside a service that decides about money: reads the columns from the database and, with `lock: true`, takes the
 *    account row's lock, so it queues behind a hold being put on (that transaction also locks the row) and work already past its check cannot slip through.
 * The database refuses a new withdrawal row for such an account too (trigger `payouts_face_hold_guard`): this module is the first line, with a clear message.
 */
export const faceHoldError = (): AppError => new AppError('face_verification_pending', FACE_HOLD_MESSAGE, 403);

export function assertNoFaceHold(account: { face_hold_at?: string | null }): void {
  if (account.face_hold_at) throw faceHoldError();
}

export async function hasFaceHold(db: Db, accountId: string): Promise<boolean> {
  return !!(await db.one<{ face_hold_at: string | null }>('SELECT face_hold_at FROM accounts WHERE id = ?', accountId))?.face_hold_at;
}
