import {
  CURRENCIES,
  type AdminListMerchantsQuery,
  type AdminMerchantDetailDto,
  type AdminMerchantDto,
  type BusinessType,
  type Currency,
  type KycStatus,
} from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { Errors } from '../../lib/errors.js';
import { toPaymentDto, type PaymentRow } from '../payments/payments.js';
import { adminFaceOf } from '../face-verification/state.js';
import { listPayoutAccountsOf } from './payout-accounts.js';
import { faceJoin, pendingCondition, PENDING_COLUMNS, toPendingDto, type PendingRow } from './pending.js';
import { ACCOUNT_ID, keyset, likeContains, OWNER_COLUMNS, OWNER_JOIN, pageBy, toOwnerDto, type OwnerRow } from './query.js';

interface MerchantRow extends OwnerRow, PendingRow {
  id: string;
  created_at: string;
  kyc_status: KycStatus;
  kyc_business_type: BusinessType | null;
  kyc_country: string | null;
  blocked_at: string | null;
}
const toMerchant = (r: MerchantRow): AdminMerchantDto => ({
  accountId: r.id,
  createdAt: r.created_at,
  kycStatus: r.kyc_status,
  businessType: r.kyc_business_type,
  country: r.kyc_country,
  blockedAt: r.blocked_at,
  owner: toOwnerDto(r),
  pending: toPendingDto(r),
});

export async function listMerchants(ctx: Ctx, q: AdminListMerchantsQuery) {
  const face = faceJoin(ctx);
  const params: (string | number)[] = [...face.params];
  let where = '';
  if (q.kycStatus) {
    where += ' AND a.kyc_status = ?';
    params.push(q.kycStatus);
  }
  if (q.blocked !== undefined) where += q.blocked ? ' AND a.blocked_at IS NOT NULL' : ' AND a.blocked_at IS NULL';
  if (q.pending) where += ` AND ${pendingCondition(q.pending)}`;
  if (q.q) {
    const like = likeContains(q.q);
    where += ` AND (a.id = ? OR EXISTS (SELECT 1 FROM users x WHERE x.account_id = a.id
                 AND (lower(x.email) LIKE ? ESCAPE '\\' OR lower(x.first_name || ' ' || x.last_name) LIKE ? ESCAPE '\\')))`;
    params.push(q.q, like, like);
  }
  const k = keyset(q.cursor, 'a.created_at', 'a.id', 'desc');
  where += k.clause;
  params.push(...k.params, q.limit + 1);
  const rows = await ctx.db.all<MerchantRow>(
    `SELECT a.id, a.created_at, a.kyc_status, a.kyc_business_type, a.kyc_country, a.blocked_at, ${OWNER_COLUMNS}, ${PENDING_COLUMNS}
       FROM accounts a ${OWNER_JOIN} ${face.sql}
      WHERE TRUE${where}
      ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    ...params,
  );
  const { page, nextCursor } = pageBy(rows, q.limit, (r) => ({ at: r.created_at, id: r.id }));
  return { data: page.map(toMerchant), nextCursor };
}

export async function merchantDetail(ctx: Ctx, accountId: string): Promise<AdminMerchantDetailDto> {
  if (!ACCOUNT_ID.test(accountId)) throw Errors.notFound('Merchant not found.');
  const { db } = ctx;
  const face = faceJoin(ctx);
  const a = await db.one<
    MerchantRow & {
      kyc_submitted_at: string | null;
      kyc_reviewed_at: string | null;
      kyc_rejection_reason: string | null;
      blocked_by_name: string | null;
      block_reason: string | null;
      face_hold_at: string | null;
      face_hold_by_name: string | null;
    }
  >(
    `SELECT a.id, a.created_at, a.kyc_status, a.kyc_business_type, a.kyc_country, a.kyc_submitted_at, a.kyc_reviewed_at, a.kyc_rejection_reason,
            a.blocked_at, a.block_reason, (SELECT s.name FROM staff_users s WHERE s.id = a.blocked_by) AS blocked_by_name,
            a.face_hold_at, (SELECT s.name FROM staff_users s WHERE s.id = a.face_hold_by) AS face_hold_by_name,
            ${OWNER_COLUMNS}, ${PENDING_COLUMNS}
       FROM accounts a ${OWNER_JOIN} ${face.sql} WHERE a.id = ?`,
    ...face.params,
    accountId,
  );
  if (!a) throw Errors.notFound('Merchant not found.');

  const users = await db.all<OwnerRow>(
    `SELECT id AS user_id, first_name, last_name, email, phone, email_verified_at, mfa_enabled_at, last_login_at, created_at AS user_created_at
       FROM users WHERE account_id = ? ORDER BY created_at, id`,
    accountId,
  );
  const totals = await db.all<{ currency: Currency; payments: number; volume: number; fees: number }>(
    `SELECT currency, COUNT(*) AS payments, COALESCE(SUM(amount), 0) AS volume, COALESCE(SUM(fee), 0) AS fees
       FROM payments WHERE account_id = ? AND mode = 'live' AND status = 'succeeded' GROUP BY currency`,
    accountId,
  );
  const balances = await db.all<{ currency: Currency; balance: number }>(
    "SELECT currency, COALESCE(SUM(amount), 0) AS balance FROM ledger_entries WHERE account_id = ? AND mode = 'live' GROUP BY currency",
    accountId,
  );
  const recent = await db.all<PaymentRow>(
    `SELECT id, account_id, mode, amount, currency, fee, net, status, method, card_brand, description, customer_email, failure_code, created_at
       FROM payments WHERE account_id = ? ORDER BY created_at DESC, id DESC LIMIT 10`,
    accountId,
  );
  const activity = await db.all<{ id: number; type: string; ts: string; ip: string | null }>(
    'SELECT id, type, ts, ip FROM audit_log WHERE account_id = ? ORDER BY id DESC LIMIT 20',
    accountId,
  );
  return {
    ...toMerchant(a),
    kycSubmittedAt: a.kyc_submitted_at,
    kycReviewedAt: a.kyc_reviewed_at,
    kycRejectionReason: a.kyc_rejection_reason,
    blockedBy: a.blocked_at ? (a.blocked_by_name ?? 'Staff') : null,
    blockReason: a.block_reason,
    users: users.map(toOwnerDto),
    face: await adminFaceOf(ctx, a),
    faceHold: a.face_hold_at ? { since: a.face_hold_at, by: a.face_hold_by_name ?? 'Staff' } : null,
    payoutAccounts: await listPayoutAccountsOf(ctx, accountId),
    live: CURRENCIES.map((currency) => {
      const t = totals.find((x) => x.currency === currency);
      const b = balances.find((x) => x.currency === currency);
      return {
        currency,
        payments: Number(t?.payments ?? 0),
        volume: Number(t?.volume ?? 0),
        fees: Number(t?.fees ?? 0),
        balance: Number(b?.balance ?? 0),
      };
    }),
    recentPayments: recent.map(toPaymentDto),
    recentActivity: activity.map((r) => ({ id: Number(r.id), type: r.type, ts: r.ts, ip: r.ip })),
  };
}
