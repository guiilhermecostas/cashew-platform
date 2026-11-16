import type { AdminBlockStateDto } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { accountBlockedMail, accountUnblockedMail } from '../../lib/account-block-mails.js';
import { Errors } from '../../lib/errors.js';
import { ACCOUNT_ID } from './query.js';
import { systemNotify } from '../notifications/system.js';
import { accountRecipients } from '../team/access.js';

interface Row {
  id: string;
  blocked_at: string | null;
  blocked_by: string | null;
  block_reason: string | null;
}

/** The state the console shows: the staff member's NAME (never an id the viewer cannot place), the internal note, the time. */
async function stateOf(ctx: Ctx, r: Row): Promise<AdminBlockStateDto> {
  const by = r.blocked_by ? await ctx.db.one<{ name: string }>('SELECT name FROM staff_users WHERE id = ?', r.blocked_by) : null;
  return {
    accountId: r.id,
    blocked: !!r.blocked_at,
    blockedAt: r.blocked_at,
    blockedBy: r.blocked_at ? (by?.name ?? 'Staff') : null,
    blockReason: r.block_reason,
  };
}

/** The merchant's users hear about it. Fire and forget, like the other decision mails: a mail problem never undoes or delays a decision. */
async function mailOwners(ctx: Ctx, accountId: string, blocked: boolean): Promise<void> {
  const origin = ctx.env.origins[0]!;
  for (const u of await accountRecipients(ctx.db, accountId))
    // everyone still on the team: a blocked account concerns all of them
    void ctx.mailer
      .send((blocked ? accountBlockedMail : accountUnblockedMail)(u.email, u.first_name, origin))
      .catch((e) => ctx.log.warn({ e }, 'account block mail failed'));
}

/**
 * Blocks (`{ reason }`) or unblocks (`null`) a merchant account (ADR-0016). The account row is locked FOR UPDATE: a payout, a payout-account change or a
 * second decision on the same account queues behind this transaction, and the state that follows is one of the two, never a mixture. Idempotent: an account
 * that is already in the requested state answers with its current state, changes nothing, writes no audit entry and sends no mail.
 * The audit entry carries the staff id (and, for a block, the internal reason); no e-mail address, no secret.
 */
export async function setAccountBlocked(
  ctx: Ctx,
  actor: { id: string; ip: string | null; userAgent: string | null },
  accountId: string,
  block: { reason: string } | null,
): Promise<AdminBlockStateDto> {
  if (!ACCOUNT_ID.test(accountId)) throw Errors.notFound('Merchant not found.');
  const { db } = ctx;
  const { state, changed } = await db.tx(async () => {
    const row = await db.one<Row>('SELECT id, blocked_at, blocked_by, block_reason FROM accounts WHERE id = ? FOR UPDATE', accountId);
    if (!row) throw Errors.notFound('Merchant not found.');
    if (!!block === !!row.blocked_at) return { state: await stateOf(ctx, row), changed: false };
    const next: Row = block
      ? { id: row.id, blocked_at: new Date().toISOString(), blocked_by: actor.id, block_reason: block.reason }
      : { id: row.id, blocked_at: null, blocked_by: null, block_reason: null };
    await db.run(
      'UPDATE accounts SET blocked_at = ?, blocked_by = ?, block_reason = ? WHERE id = ?',
      next.blocked_at,
      next.blocked_by,
      next.block_reason,
      row.id,
    );
    await ctx.audit.record(
      block ? 'admin.merchant.blocked' : 'admin.merchant.unblocked',
      { accountId: row.id, ip: actor.ip, userAgent: actor.userAgent },
      block ? { staffId: actor.id, reason: block.reason } : { staffId: actor.id },
    );
    await systemNotify(ctx, row.id, block ? 'account.blocked' : 'account.unblocked'); // the internal reason is never part of it
    return { state: await stateOf(ctx, next), changed: true };
  });
  if (changed) await mailOwners(ctx, accountId, !!block);
  return state;
}
