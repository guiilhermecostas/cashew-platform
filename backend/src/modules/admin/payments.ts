import type { AdminListPaymentsQuery, AdminPaymentDto } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';
import { Errors } from '../../lib/errors.js';
import { toPaymentDto, type PaymentRow } from '../payments/payments.js';
import { ACCOUNT_ID, keyset, likeContains, pageBy } from './query.js';

type Row = PaymentRow & { merchant_email: string | null; provider: string | null; provider_ref: string | null };

/**
 * The processor's own reference of a sale (ADR-0046): the card processor's payment, or the Pix partner's code of the charge that holds (or held) the money.
 * It is kept for staff only: a merchant's contract never carries it, so a sale is known to merchants by its own id alone.
 */
const PROCESSOR_REF = `LEFT JOIN LATERAL (
         SELECT x.provider, x.ref FROM (
           SELECT pc.provider, pc.provider_ref AS ref, (pc.status IN ('paid','refund_requested','refunded','med'))::int AS rank, pc.created_at AS at
             FROM pix_charges pc WHERE pc.session_id = p.id
           UNION ALL
           SELECT cs.provider, cs.provider_ref, 0, cs.created_at FROM checkout_sessions cs WHERE cs.id = p.id AND cs.provider_ref IS NOT NULL
         ) x ORDER BY x.rank DESC, x.at DESC LIMIT 1
       ) pr ON true`;

/** Sales across every merchant. Every value is bound as a parameter; the search text only ever ends up inside a LIKE pattern with its wildcards escaped. */
export async function listAdminPayments(ctx: Ctx, q: AdminListPaymentsQuery) {
  const params: (string | number)[] = [q.mode];
  let where = 'p.mode = ?';
  const add = (clause: string, value: string) => {
    where += ` AND ${clause}`;
    params.push(value);
  };
  if (q.status) add('p.status = ?', q.status);
  if (q.currency) add('p.currency = ?', q.currency);
  if (q.createdFrom) add('p.created_at >= ?', q.createdFrom);
  if (q.createdTo) add('p.created_at < ?', q.createdTo);
  if (q.accountId) {
    if (!ACCOUNT_ID.test(q.accountId)) throw Errors.validation('Check the filters.', { accountId: 'Not a valid account id' });
    where += ' AND p.account_id = ?';
    params.push(q.accountId);
  }
  if (q.q) {
    const like = likeContains(q.q);
    where += ` AND (p.id = ? OR p.account_id = ? OR lower(pr.ref) = lower(?) OR lower(p.customer_email) LIKE ? ESCAPE '\\' OR lower(o.email) LIKE ? ESCAPE '\\')`;
    params.push(q.q, q.q, q.q, like, like);
  }
  const k = keyset(q.cursor, 'p.created_at', 'p.id', 'desc');
  where += k.clause;
  params.push(...k.params, q.limit + 1);
  const rows = await ctx.db.all<Row>(
    `SELECT p.id, p.account_id, p.mode, p.amount, p.currency, p.fee, p.net, p.status, p.method, p.card_brand, p.description,
            p.customer_email, p.failure_code, p.created_at, o.email AS merchant_email, pr.provider, pr.ref AS provider_ref
       FROM payments p
       LEFT JOIN LATERAL (SELECT email FROM users WHERE account_id = p.account_id ORDER BY created_at, id LIMIT 1) o ON true
       ${PROCESSOR_REF}
      WHERE ${where}
      ORDER BY p.created_at DESC, p.id DESC LIMIT ?`,
    ...params,
  );
  const { page, nextCursor } = pageBy(rows, q.limit, (r) => ({ at: r.created_at, id: r.id }));
  const data: AdminPaymentDto[] = page.map((r) => ({
    ...toPaymentDto(r),
    accountId: r.account_id,
    merchantEmail: r.merchant_email,
    provider: r.provider,
    providerRef: r.provider_ref,
  }));
  return { data, nextCursor };
}
