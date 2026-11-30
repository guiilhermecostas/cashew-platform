import { pixPayoutStatusOf, type PixOutLimits, type PixPayoutApiDto } from '@cashew/shared';
import type { Db } from '../../db/client.js';
import { DAY_MS, availableBalance } from '../payments/ledger.js';
import { payoutStatusAt, type PayoutRow } from '../payments/payouts.js';
import { pixOutStateFor, pixTermsFor } from './terms.js';

/** The metadata a merchant attached, as stored (JSON text of string values); an unreadable value is an empty object, never a failure. */
function metadataOf(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v))
      return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    /* fall through */
  }
  return {};
}

/**
 * A Pix withdrawal as the API shows it. The key is NEVER here (only the masked label), the bank's end-to-end id appears once it is paid, and the status says
 * `pending_review` while a large amount waits for a staff member's approval. A TEST one follows the clock exactly like a test USDT withdrawal.
 */
export function toPixApiDto(r: PayoutRow, now = Date.now()): PixPayoutApiDto {
  const status = payoutStatusAt({ mode: r.mode, status: r.status, created_at: r.created_at, arrival_date: r.arrival_date }, now);
  return {
    id: r.id,
    object: 'pix_payout',
    mode: r.mode,
    status: pixPayoutStatusOf({ status, needsApproval: !!r.needs_approval, approvedAt: r.approved_at ?? null }),
    currency: 'BRL',
    amount: Number(r.net_amount ?? 0),
    fee: Number(r.fee),
    total: Number(r.amount),
    keyType: r.pix_key_type ?? 'random',
    keyMasked: r.destination_label,
    description: r.description ?? null,
    metadata: metadataOf(r.metadata),
    endToEndId: r.end_to_end_id ?? null,
    failureReason: r.failure_reason,
    createdAt: r.created_at,
    idempotencyKey: r.idempotency_key,
  };
}

/** What this merchant may ask for right now (`GET /v1/pix-payouts/limits`): the terms, what is already used and what can be debited. */
export async function pixOutLimits(db: Db, accountId: string, mode: 'test' | 'live', now = new Date()): Promise<PixOutLimits> {
  const terms = await pixTermsFor(db, accountId, now.getTime());
  const state = await pixOutStateFor(db, accountId, now.getTime());
  const day = await db.one<{ n: number }>(
    "SELECT COALESCE(SUM(amount), 0) AS n FROM payouts WHERE account_id = ? AND mode = ? AND rail = 'pix' AND status IN ('pending','in_transit','paid') AND created_at >= ?",
    accountId,
    mode,
    new Date(now.getTime() - DAY_MS).toISOString(),
  );
  const hour = await db.one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM payouts WHERE account_id = ? AND mode = ? AND rail = 'pix' AND status <> 'canceled' AND created_at >= ?",
    accountId,
    mode,
    new Date(now.getTime() - 3_600_000).toISOString(),
  );
  return {
    // a test key is a simulation: it works while the real capability is off
    active: mode === 'test' ? true : state.active,
    inactiveReason: mode === 'test' ? null : state.inactiveReason,
    mode,
    fee: terms.fee,
    min: terms.min,
    maxPerTransfer: terms.maxPerTransfer,
    maxDaily: terms.maxDaily,
    usedToday: Number(day?.n ?? 0),
    maxPerHour: terms.maxPerHour,
    usedThisHour: Number(hour?.n ?? 0),
    approvalThreshold: terms.approvalThreshold,
    available: Math.max(0, await availableBalance(db, accountId, mode, 'BRL', now)),
  };
}
