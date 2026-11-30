import type { PaymentDto, PixStatus } from '@cashew/shared';
import type { Ctx } from '../../lib/context.js';

/**
 * Adds `pixStatus` to the Pix payments of a page of payment lines (a leaf module: it imports nothing from the checkout code). A payment exists only once money
 * moved, so its charge is `paid`, `refund_requested`, `refunded` or `med`; one query for the whole page, none when the page has no Pix payment.
 */
export async function withPixStatus(ctx: Ctx, payments: PaymentDto[]): Promise<PaymentDto[]> {
  const ids = payments.filter((p) => p.method === 'pix').map((p) => p.id);
  if (ids.length === 0) return payments;
  const rows = await ctx.db.all<{ session_id: string; status: PixStatus }>(
    `SELECT DISTINCT ON (session_id) session_id, status FROM pix_charges
      WHERE session_id IN (${ids.map(() => '?').join(',')}) AND status IN ('paid','refund_requested','refunded','med')
      ORDER BY session_id, created_at DESC, id DESC`,
    ...ids,
  );
  const byId = new Map(rows.map((r) => [r.session_id, r.status]));
  return payments.map((p) => (byId.has(p.id) ? { ...p, pixStatus: byId.get(p.id)! } : p));
}
