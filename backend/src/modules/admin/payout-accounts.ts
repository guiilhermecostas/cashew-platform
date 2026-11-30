import type {
  AdminListPayoutAccountsQuery,
  AdminPayoutAccountDto,
  KycStatus,
  PayoutAccountStatus,
  PayoutNetwork,
  PixKeyType,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors } from '../../lib/errors.js';
import { approvePayoutAccount, rejectPayoutAccount } from '../payout-accounts/review.js';
import { BANK_ID, fullName, keyset, likeContains, pageBy } from './query.js';

interface Row {
  id: string;
  account_id: string;
  kind: 'wallet' | 'pix';
  network: PayoutNetwork | null;
  pix_key_type: PixKeyType | null;
  account_holder: string;
  label: string;
  status: PayoutAccountStatus;
  created_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
  rejection_reason: string | null;
  staff_name: string | null;
  first_name: string;
  last_name: string;
  email: string;
  kyc_status: KycStatus;
  sort_at: string;
}

/** Only the columns staff may see: the wallet's name and the MASKED label. `details_enc` (the address) is never selected. */
const SELECT = `SELECT b.id, b.account_id, b.kind, b.network, b.pix_key_type, b.account_holder, b.label, b.status, b.created_at, b.reviewed_at, b.reviewed_by,
       b.rejection_reason, s.name AS staff_name, o.first_name, o.last_name, o.email, a.kyc_status,
       CASE WHEN b.status = 'in_review' THEN b.created_at ELSE COALESCE(b.reviewed_at, b.created_at) END AS sort_at
  FROM bank_accounts b
  JOIN accounts a ON a.id = b.account_id
  JOIN LATERAL (SELECT first_name, last_name, email FROM users WHERE account_id = a.id ORDER BY created_at, id LIMIT 1) o ON true
  LEFT JOIN staff_users s ON s.id = b.reviewed_by`;

/** The staff member's name, 'Identity review' when the business verification covered it, 'System' for anything automatic or unknown. */
const reviewedBy = (r: Row): string | null =>
  !r.reviewed_by ? null : r.staff_name ? r.staff_name : r.reviewed_by === 'kyc' ? 'Identity review' : 'System';

const toDto = (r: Row): AdminPayoutAccountDto => ({
  id: r.id,
  accountId: r.account_id,
  ...(r.kind === 'pix' ? { kind: 'pix' as const, pixKeyType: r.pix_key_type } : {}),
  network: r.network,
  name: r.account_holder,
  label: r.label,
  status: r.status,
  createdAt: r.created_at,
  reviewedAt: r.reviewed_at,
  reviewedBy: reviewedBy(r),
  rejectionReason: r.status === 'rejected' ? r.rejection_reason : null,
  owner: { name: fullName(r), email: r.email },
  kycStatus: r.kyc_status,
});

/** The review queue is read oldest-first (first in, first reviewed); everything else newest-first. */
export async function listPayoutAccounts(ctx: Ctx, q: AdminListPayoutAccountsQuery) {
  const params: (string | number)[] = [q.status];
  let where = 'b.deleted_at IS NULL AND b.status = ?';
  if (q.network) {
    where += ' AND b.network = ?';
    params.push(q.network);
  }
  if (q.kind) {
    where += ' AND b.kind = ?';
    params.push(q.kind);
  }
  if (q.q) {
    const like = likeContains(q.q);
    where += ` AND (b.id = ? OR b.account_id = ? OR lower(o.email) LIKE ? ESCAPE '\\' OR lower(o.first_name || ' ' || o.last_name) LIKE ? ESCAPE '\\'
                    OR lower(b.account_holder) LIKE ? ESCAPE '\\')`;
    params.push(q.q, q.q, like, like, like);
  }
  const queue = q.status === 'in_review';
  const sortExpr = queue ? 'b.created_at' : 'COALESCE(b.reviewed_at, b.created_at)';
  const k = keyset(q.cursor, sortExpr, 'b.id', queue ? 'asc' : 'desc');
  where += k.clause;
  params.push(...k.params, q.limit + 1);
  const rows = await ctx.db.all<Row>(
    `${SELECT} WHERE ${where} ORDER BY ${sortExpr} ${queue ? 'ASC' : 'DESC'}, b.id ${queue ? 'ASC' : 'DESC'} LIMIT ?`,
    ...params,
  );
  const { page, nextCursor } = pageBy(rows, q.limit, (r) => ({ at: r.sort_at, id: r.id }));
  return { data: page.map(toDto), nextCursor };
}

/** Every payout account of one merchant (any status), newest first. */
export async function listPayoutAccountsOf(ctx: Ctx, accountId: string): Promise<AdminPayoutAccountDto[]> {
  const rows = await ctx.db.all<Row>(
    `${SELECT} WHERE b.account_id = ? AND b.deleted_at IS NULL ORDER BY b.created_at DESC, b.id DESC`,
    accountId,
  );
  return rows.map(toDto);
}

export async function getPayoutAccount(ctx: Ctx, id: string): Promise<AdminPayoutAccountDto> {
  if (!BANK_ID.test(id)) throw Errors.notFound('Payout account not found.');
  const r = await ctx.db.one<Row>(`${SELECT} WHERE b.id = ? AND b.deleted_at IS NULL`, id);
  if (!r) throw Errors.notFound('Payout account not found.');
  return toDto(r);
}

/** Approve. Already approved: nothing changes and no second e-mail goes out (the current state is returned). */
export async function approveAccount(ctx: Ctx, id: string, staffId: string): Promise<AdminPayoutAccountDto> {
  await getPayoutAccount(ctx, id);
  await approvePayoutAccount(ctx, id, staffId, { staff: true });
  return getPayoutAccount(ctx, id);
}

export async function rejectAccount(ctx: Ctx, id: string, reason: string, staffId: string): Promise<AdminPayoutAccountDto> {
  await getPayoutAccount(ctx, id);
  if (!(await rejectPayoutAccount(ctx, id, reason, staffId, { staff: true })))
    throw new AppError('conflict', 'This payout account was already rejected.', 409);
  return getPayoutAccount(ctx, id);
}
