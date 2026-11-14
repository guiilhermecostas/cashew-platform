import { CURRENCIES, type AdminOverviewDto, type Currency } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { openWithdrawalCount } from './withdrawals.js';

const DAY = 86_400_000;

export async function overview(ctx: Ctx, now = new Date()): Promise<AdminOverviewDto> {
  const { db } = ctx;
  const week = new Date(now.getTime() - 7 * DAY).toISOString();
  const month = new Date(now.getTime() - 30 * DAY).toISOString();
  const m = (await db.one<{ total: number; verified: number; fresh: number; pending: number; blocked: number }>(
    `SELECT COUNT(*) AS total,
            COUNT(*) FILTER (WHERE kyc_status = 'approved') AS verified,
            COUNT(*) FILTER (WHERE created_at >= ?) AS fresh,
            COUNT(*) FILTER (WHERE kyc_status = 'pending_review') AS pending,
            COUNT(*) FILTER (WHERE blocked_at IS NOT NULL) AS blocked
       FROM accounts`,
    week,
  ))!;
  const banks = (await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM bank_accounts WHERE status = 'in_review' AND deleted_at IS NULL"))!
    .n;
  const vol = await db.all<{ currency: Currency; payments: number; amount: number; fees: number }>(
    `SELECT currency, COUNT(*) AS payments, COALESCE(SUM(amount), 0) AS amount, COALESCE(SUM(fee), 0) AS fees
       FROM payments WHERE mode = 'live' AND status = 'succeeded' AND created_at >= ? GROUP BY currency`,
    month,
  );
  return {
    merchants: { total: Number(m.total), verified: Number(m.verified), newLast7Days: Number(m.fresh), blocked: Number(m.blocked) },
    queues: {
      verificationsPending: Number(m.pending),
      payoutAccountsInReview: Number(banks),
      withdrawalsOpen: await openWithdrawalCount(ctx),
    },
    volume30d: CURRENCIES.map((currency) => {
      const v = vol.find((x) => x.currency === currency);
      return { currency, payments: Number(v?.payments ?? 0), amount: Number(v?.amount ?? 0), fees: Number(v?.fees ?? 0) };
    }),
  };
}
