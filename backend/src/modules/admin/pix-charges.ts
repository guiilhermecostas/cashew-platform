import type { AdminListPixChargesQuery, AdminPixChargeDto } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { Errors } from '../../lib/errors.js';
import { ACCOUNT_ID, keyset, likeContains, pageBy } from './query.js';

interface Row {
  session_id: string;
  account_id: string;
  mode: 'test' | 'live';
  amount: string | number;
  status: 'pending' | 'expired';
  failure_code: string | null;
  provider: string;
  provider_ref: string | null;
  created_at: string;
  expires_at: string;
  description: string | null;
  customer_email: string | null;
  merchant_email: string | null;
  id: string;
}

/**
 * Pix codes that never became a payment (`pending`, `expired`), across every merchant. A paid code is a payment and is in the payments list. Every value is
 * bound as a parameter; the search text only ever ends up inside a LIKE pattern with its wildcards escaped, or in an exact comparison.
 */
export async function listAdminPixCharges(ctx: Ctx, q: AdminListPixChargesQuery) {
  const params: (string | number)[] = [q.mode];
  let where = `c.mode = ? AND c.status IN ('pending','expired')`;
  if (q.createdFrom) {
    where += ' AND c.created_at >= ?';
    params.push(q.createdFrom);
  }
  if (q.createdTo) {
    where += ' AND c.created_at < ?';
    params.push(q.createdTo);
  }
  if (q.accountId) {
    if (!ACCOUNT_ID.test(q.accountId)) throw Errors.validation('Check the filters.', { accountId: 'Not a valid account id' });
    where += ' AND c.account_id = ?';
    params.push(q.accountId);
  }
  if (q.q) {
    const like = likeContains(q.q);
    where += ` AND (c.session_id = ? OR c.account_id = ? OR lower(c.provider_ref) = lower(?) OR lower(s.customer_email) LIKE ? ESCAPE '\\' OR lower(o.email) LIKE ? ESCAPE '\\')`;
    params.push(q.q, q.q, q.q, like, like);
  }
  const k = keyset(q.cursor, 'c.created_at', 'c.id', 'desc');
  where += k.clause;
  params.push(...k.params, q.limit + 1);
  const rows = await ctx.db.all<Row>(
    `SELECT c.id, c.session_id, c.account_id, c.mode, c.amount, c.status, c.failure_code, c.provider, c.provider_ref, c.created_at, c.expires_at,
            s.description, s.customer_email, o.email AS merchant_email
       FROM pix_charges c
       JOIN checkout_sessions s ON s.id = c.session_id
       LEFT JOIN LATERAL (SELECT email FROM users WHERE account_id = c.account_id ORDER BY created_at, id LIMIT 1) o ON true
      WHERE ${where}
      ORDER BY c.created_at DESC, c.id DESC LIMIT ?`,
    ...params,
  );
  const { page, nextCursor } = pageBy(rows, q.limit, (r) => ({ at: r.created_at, id: r.id }));
  const data: AdminPixChargeDto[] = page.map((r) => ({
    id: r.session_id,
    mode: r.mode,
    accountId: r.account_id,
    merchantEmail: r.merchant_email,
    amount: Number(r.amount),
    currency: 'BRL',
    pixStatus: r.status,
    failureCode: r.failure_code,
    description: r.description,
    customerEmail: r.customer_email,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    provider: r.provider,
    providerRef: r.provider_ref,
  }));
  return { data, nextCursor };
}
