import type { PayoutNetwork } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { AppError, Errors } from '../../lib/errors.js';
import { payoutAccountDecisionMail } from '../../lib/payout-account-mails.js';
import { systemNotify } from '../notifications/system.js';
import { accountRecipients } from '../team/access.js';
import { auditSubject } from './accounts.js';

/**
 * The review side of payout accounts. Approval is performed by Cash.ew staff in the staff console (modules/admin, ADR-0014), which calls
 * `approvePayoutAccount` / `rejectPayoutAccount` with `{ staff: true }` (the dev-only routes in modules/dev do the same for QA, without it).
 * Both are state-checked (only an account `in_review` can be decided), transactional, audited (ids and network only) and announce the decision by e-mail.
 */
interface ReviewRow {
  id: string;
  account_id: string;
  kind: 'wallet' | 'pix';
  network: PayoutNetwork | null;
  label: string;
  status: 'in_review' | 'approved' | 'rejected';
}
const load = async (ctx: Ctx, id: string): Promise<ReviewRow> => {
  // FOR UPDATE: two reviewers deciding the same account at once queue up; the second one then sees the first one's decision.
  const row = await ctx.db.one<ReviewRow>(
    'SELECT id, account_id, kind, network, label, status FROM bank_accounts WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
    id,
  );
  if (!row) throw Errors.notFound('Payout account not found.');
  return row;
};

async function mailOwners(ctx: Ctx, row: ReviewRow, decision: Parameters<typeof payoutAccountDecisionMail>[4]) {
  const origin = ctx.env.origins[0]!;
  for (const u of await accountRecipients(ctx.db, row.account_id, 'wallets:read')) {
    void ctx.mailer.send(payoutAccountDecisionMail(u.email, u.first_name, origin, { label: row.label }, decision)).catch(() => undefined); // mail problems never block a decision
  }
}

/** `staff`: the decision comes from the staff console: the audit entry gets the `admin.` prefix and the business must already be verified. */
export interface ReviewOptions {
  staff?: boolean;
}
const auditType = (opts: ReviewOptions, what: 'approved' | 'rejected') => `${opts.staff ? 'admin.' : ''}payout_account.${what}`;

/** `in_review` -> `approved`. Already approved: no-op (false). Rejected: 409. */
export async function approvePayoutAccount(ctx: Ctx, id: string, reviewerId: string, opts: ReviewOptions = {}): Promise<boolean> {
  const row = await ctx.db.tx(async () => {
    const r = await load(ctx, id);
    if (r.status === 'approved') return null;
    if (r.status !== 'in_review') throw new AppError('conflict', 'Only a payout account that is in review can be approved.', 409);
    if (opts.staff) {
      const kyc = await ctx.db.one<{ kyc_status: string }>('SELECT kyc_status FROM accounts WHERE id = ?', r.account_id);
      if (kyc?.kyc_status !== 'approved')
        throw new AppError(
          'kyc_invalid_state',
          'Verify the business first: a payout account can only be approved for a verified business.',
          409,
        );
    }
    await ctx.db.run(
      "UPDATE bank_accounts SET status = 'approved', reviewed_at = ?, reviewed_by = ?, rejection_reason = NULL WHERE id = ? AND status = 'in_review'",
      new Date().toISOString(),
      reviewerId,
      id,
    );
    await ctx.audit.record(
      auditType(opts, 'approved'),
      { accountId: r.account_id },
      { bankAccountId: id, ...auditSubject(r), reviewer: reviewerId },
    );
    await systemNotify(ctx, r.account_id, 'wallet.approved');
    return r;
  });
  if (!row) return false;
  await mailOwners(ctx, row, { approved: true });
  return true;
}

/** `in_review` -> `rejected` with a reason the owner will read. Already rejected: no-op (false). Approved: 409. A rejected wallet stops counting toward the limit. */
export async function rejectPayoutAccount(
  ctx: Ctx,
  id: string,
  reason: string,
  reviewerId: string,
  opts: ReviewOptions = {},
): Promise<boolean> {
  const text = reason.trim().slice(0, 300) || 'We could not verify this wallet.';
  const row = await ctx.db.tx(async () => {
    const r = await load(ctx, id);
    if (r.status === 'rejected') return null;
    if (r.status !== 'in_review') throw new AppError('conflict', 'Only a payout account that is in review can be rejected.', 409);
    await ctx.db.run(
      "UPDATE bank_accounts SET status = 'rejected', reviewed_at = ?, reviewed_by = ?, rejection_reason = ? WHERE id = ? AND status = 'in_review'",
      new Date().toISOString(),
      reviewerId,
      text,
      id,
    );
    await ctx.audit.record(
      auditType(opts, 'rejected'),
      { accountId: r.account_id },
      { bankAccountId: id, ...auditSubject(r), reviewer: reviewerId },
    );
    await systemNotify(ctx, r.account_id, 'wallet.rejected');
    return r;
  });
  if (!row) return false;
  await mailOwners(ctx, row, { approved: false, reason: text });
  return true;
}

/**
 * Accounts added through the verification wizard are covered by the identity review: approving the business approves them, in the same
 * transaction as the KYC decision (called by `approveKyc`). Accounts added later (Settings > Payouts) are never touched by it, because they only
 * exist once the business is already approved.
 */
export async function approveWizardPayoutAccounts(ctx: Ctx, accountId: string): Promise<number> {
  const rows = await ctx.db.all<Pick<ReviewRow, 'id' | 'kind' | 'network'>>(
    "SELECT id, kind, network FROM bank_accounts WHERE account_id = ? AND status = 'in_review' AND deleted_at IS NULL",
    accountId,
  );
  const now = new Date().toISOString();
  for (const r of rows) {
    await ctx.db.run(
      "UPDATE bank_accounts SET status = 'approved', reviewed_at = ?, reviewed_by = 'kyc' WHERE id = ? AND status = 'in_review'",
      now,
      r.id,
    );
    await ctx.audit.record('payout_account.approved', { accountId }, { bankAccountId: r.id, ...auditSubject(r), reviewer: 'kyc' });
  }
  return rows.length;
}
