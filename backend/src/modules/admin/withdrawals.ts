import type { AdminListWithdrawalsQuery, AdminWithdrawalDto, Currency, PayoutNetwork, PayoutStatus, PixKeyType } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { Errors } from '../../lib/errors.js';
import { formatRate, isConvertedForWithdrawal } from '@cashew/shared';
import { fullName, keyset, likeContains, OWNER_JOIN, pageBy } from './query.js';

/**
 * The withdrawal desk (ADR-0017): LIVE withdrawals as staff see them. A list never carries the destination address (only the masked label): the
 * address is decrypted by `revealWithdrawalAddress` (payments/payouts.ts), one withdrawal at a time, as an audited event.
 */
interface Row {
  id: string;
  account_id: string;
  status: PayoutStatus;
  network: PayoutNetwork | null;
  destination_label: string;
  amount: number;
  currency: Currency;
  fee: number;
  usdt_amount: number;
  fx_rate_ppm: number;
  tx_hash: string | null;
  rail: 'usdt' | 'pix';
  pix_key_type: PixKeyType | null;
  net_amount: number | null;
  end_to_end_id: string | null;
  source: 'dashboard' | 'api';
  needs_approval: boolean;
  approved_at: string | null;
  failure_reason: string | null;
  created_at: string;
  processed_at: string | null;
  staff_name: string | null;
  first_name: string;
  last_name: string;
  email: string;
  sort_at: string;
}

/** Only the columns staff may see: `address_enc` is never selected. */
const SELECT = `SELECT p.id, p.account_id, p.status, p.network, p.destination_label, p.amount, p.currency, p.fee, p.usdt_amount, p.fx_rate_ppm,
       p.tx_hash, p.rail, p.pix_key_type, p.net_amount, p.end_to_end_id, p.source, p.needs_approval, p.approved_at, p.failure_reason, p.created_at, p.processed_at, s.name AS staff_name, o.first_name, o.last_name, o.email,
       CASE WHEN p.status IN ('pending','in_transit') THEN p.created_at ELSE COALESCE(p.processed_at, p.created_at) END AS sort_at
  FROM payouts p
  JOIN accounts a ON a.id = p.account_id
  ${OWNER_JOIN}
  LEFT JOIN staff_users s ON s.id = p.processed_by`;

const toDto = (r: Row): AdminWithdrawalDto => ({
  id: r.id,
  accountId: r.account_id,
  merchant: { name: fullName(r), email: r.email },
  status: r.status,
  network: r.network,
  destination: r.destination_label,
  amount: Number(r.amount),
  currency: r.currency,
  // A Pix withdrawal has no USD side: `fee` is in centavos, `netAmount` is what the recipient receives and `amount` what left the balance.
  grossUsd: r.rail === 'pix' ? 0 : Number(r.usdt_amount) + Number(r.fee),
  fee: Number(r.fee),
  usdtAmount: Number(r.usdt_amount),
  exchangeRate: r.rail !== 'pix' && isConvertedForWithdrawal(r.currency) ? formatRate(Number(r.fx_rate_ppm)) : null,
  txHash: r.tx_hash,
  rail: r.rail ?? 'usdt',
  pixKeyType: r.pix_key_type ?? null,
  netAmount: r.net_amount == null ? null : Number(r.net_amount),
  endToEndId: r.end_to_end_id ?? null,
  source: r.source ?? 'dashboard',
  needsApproval: !!r.needs_approval,
  approvedAt: r.approved_at ?? null,
  failureReason: r.failure_reason,
  createdAt: r.created_at,
  processedAt: r.processed_at,
  processedBy: r.staff_name,
});

const OPEN = new Set<PayoutStatus>(['pending', 'in_transit']);

/** The open queue (pending, in transit) is read oldest-first (first in, first paid); everything else newest-first. */
export async function listWithdrawals(ctx: Ctx, q: AdminListWithdrawalsQuery) {
  const params: (string | number)[] = [q.status];
  let where = "p.mode = 'live' AND p.status = ?";
  if (q.network) {
    where += ' AND p.network = ?';
    params.push(q.network);
  }
  if (q.rail) {
    where += ' AND p.rail = ?';
    params.push(q.rail);
  }
  if (q.q) {
    const like = likeContains(q.q);
    where += ` AND (p.id = ? OR p.account_id = ? OR p.tx_hash = ? OR p.end_to_end_id = ? OR lower(o.email) LIKE ? ESCAPE '\\' OR lower(o.first_name || ' ' || o.last_name) LIKE ? ESCAPE '\\')`;
    params.push(q.q, q.q, q.q.toLowerCase(), q.q, like, like);
  }
  const queue = OPEN.has(q.status);
  const sortExpr = queue ? 'p.created_at' : 'COALESCE(p.processed_at, p.created_at)';
  const k = keyset(q.cursor, sortExpr, 'p.id', queue ? 'asc' : 'desc');
  where += k.clause;
  params.push(...k.params, q.limit + 1);
  const rows = await ctx.db.all<Row>(
    `${SELECT} WHERE ${where} ORDER BY ${sortExpr} ${queue ? 'ASC' : 'DESC'}, p.id ${queue ? 'ASC' : 'DESC'} LIMIT ?`,
    ...params,
  );
  const { page, nextCursor } = pageBy(rows, q.limit, (r) => ({ at: r.sort_at, id: r.id }));
  return { data: page.map(toDto), nextCursor };
}

export async function getWithdrawal(ctx: Ctx, id: string): Promise<AdminWithdrawalDto> {
  const r = await ctx.db.one<Row>(`${SELECT} WHERE p.id = ? AND p.mode = 'live'`, id);
  if (!r) throw Errors.notFound('Withdrawal not found.');
  return toDto(r);
}

/** Live withdrawals waiting for staff (pending + in transit), for the overview. */
export async function openWithdrawalCount(ctx: Ctx): Promise<number> {
  return Number(
    (await ctx.db.one<{ n: number }>("SELECT COUNT(*) AS n FROM payouts WHERE mode = 'live' AND status IN ('pending','in_transit')"))!.n,
  );
}
