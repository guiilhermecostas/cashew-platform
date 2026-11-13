import { kpiRatios, type KpiReport } from '@cashew/shared';
import { formatNumber, money } from '../../../lib/format';
import { formatRate, percentDelta, pointsDelta } from '../format';
import { Tile } from '../parts';

/** The headline numbers, each compared with the previous period of the same length (good/bad follows what an improvement means). */
export function SummarySection({ r, loading }: { r: KpiReport | undefined; loading: boolean }) {
  const cur = r?.totals.current;
  const prev = r?.totals.previous;
  const a = cur && kpiRatios(cur);
  const b = prev && kpiRatios(prev);
  const m = (n: number) => (r ? money(n, r.currency) : '');
  const d = (pick: 'gross' | 'fees' | 'approved' | 'rejected' | 'refundCount' | 'refundAmount', better: 'up' | 'down' | 'none') =>
    cur && prev ? percentDelta(cur[pick], prev[pick], better) : undefined;
  const sk = loading || !r || !cur || !prev || !a || !b;

  return (
    <section className="kpi-tiles" aria-label="Summary">
      <Tile
        loading={sk}
        label="Gross volume"
        info="Total amount of approved payments, before fees and refunds."
        value={cur && m(cur.gross)}
        delta={d('gross', 'up')}
        caption="Approved payments"
      />
      <Tile
        loading={sk}
        label="Net volume"
        info="Gross volume minus processing fees. Refunds are shown separately."
        value={a && m(a.net)}
        delta={a && b ? percentDelta(a.net, b.net, 'up') : undefined}
        caption="After fees"
      />
      <Tile
        loading={sk}
        label="Fees"
        info="Processing fees charged on approved payments. Fees move with volume, so their change is shown without a good or bad colour."
        value={cur && m(cur.fees)}
        delta={d('fees', 'none')}
        caption={a && cur && cur.gross > 0 ? `${formatRate(cur.fees / cur.gross, 2)} of gross` : '—'}
      />
      <Tile
        loading={sk}
        label="Approved payments"
        info="Payments that were charged successfully, including those refunded later."
        value={cur && formatNumber(cur.approved)}
        delta={d('approved', 'up')}
        caption="Count"
      />
      <Tile
        loading={sk}
        label="Average ticket"
        info="Gross volume divided by the number of approved payments."
        value={a && (a.averageTicket === null ? '—' : m(a.averageTicket))}
        delta={
          a && b && a.averageTicket !== null && b.averageTicket !== null ? percentDelta(a.averageTicket, b.averageTicket, 'up') : undefined
        }
        caption="Per approved payment"
      />
      <Tile
        loading={sk}
        label="Approval rate"
        info="Approved payments divided by all payment attempts (approved plus rejected)."
        value={a && formatRate(a.approvalRate)}
        delta={a && b ? pointsDelta(a.approvalRate, b.approvalRate, 'up') : undefined}
        caption="Approved of all attempts"
      />
      <Tile
        loading={sk}
        label="Rejected payments"
        info="Attempts that were declined. Fewer is better."
        value={cur && formatNumber(cur.rejected)}
        delta={d('rejected', 'down')}
        caption={a && a.approvalRate !== null ? `${formatRate(1 - a.approvalRate)} of attempts` : '—'}
      />
      <Tile
        loading={sk}
        label="Refunds"
        info="Number of refunds issued in this period. A partial refund counts once."
        value={cur && formatNumber(cur.refundCount)}
        delta={d('refundCount', 'down')}
        caption="Count"
      />
      <Tile
        loading={sk}
        label="Refunded amount"
        info="Total amount refunded in this period, by refund date."
        value={cur && m(cur.refundAmount)}
        delta={d('refundAmount', 'down')}
        caption="Returned to customers"
      />
      <Tile
        loading={sk}
        label="Refund rate"
        info="Refunded amount divided by gross volume of the same period."
        value={a && formatRate(a.refundRate)}
        delta={a && b ? pointsDelta(a.refundRate, b.refundRate, 'down') : undefined}
        caption="Of gross volume"
      />
    </section>
  );
}
