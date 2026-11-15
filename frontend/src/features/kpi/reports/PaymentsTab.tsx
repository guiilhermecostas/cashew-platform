import { KPI_DECLINE_LABELS, safeRatio, type KpiPaymentsReport } from '@cashew/shared';
import { formatNumber } from '../../../lib/format';
import { formatRate, percentDelta, pointsDelta } from '../format';
import { SectionCard, Tile, share } from '../parts';
import { BreakdownBlock, TrendBlock, againstText, brandName, methodName, type BreakdownRow } from '../reportParts';
import { ReportFrame } from '../ReportFrame';
import { useKpiReport } from '../reportApi';
import { useKpiFilters } from '../useKpiFilters';

const rate = (a: number, r: number) => safeRatio(a, a + r);

function PaymentsView({ r }: { r: KpiPaymentsReport }) {
  const t = r.totals.current;
  const p = r.totals.previous;
  const against = againstText(r.meta);
  const f = r.funnel;
  const attempts = t.approved + t.rejected;
  const split = (list: KpiPaymentsReport['byMethod'], name: (k: string) => string): BreakdownRow[] =>
    list.map((m) => ({
      key: m.key,
      label: name(m.key),
      value: m.approved + m.rejected,
      display: `${formatRate(rate(m.approved, m.rejected))} approved`,
      cells: [
        formatNumber(m.approved),
        formatNumber(m.rejected),
        formatRate(rate(m.approved, m.rejected)),
        m.previous ? pointsDelta(rate(m.approved, m.rejected), rate(m.previous.approved, m.previous.rejected), 'up', against).text : '—',
      ],
    }));
  const cols = [
    { header: 'Approved', align: 'right' as const },
    { header: 'Rejected', align: 'right' as const },
    { header: 'Approval rate', align: 'right' as const },
    { header: 'vs comparison', align: 'right' as const },
  ];
  const reasons: BreakdownRow[] = r.reasons.map((x) => ({
    key: x.reason,
    label: KPI_DECLINE_LABELS[x.reason],
    value: x.count,
    display: `${formatNumber(x.count)} · ${share(x.count, t.rejected)}`,
    cells: [formatNumber(x.count), share(x.count, t.rejected), x.previousCount === null ? '—' : formatNumber(x.previousCount)],
  }));
  return (
    <>
      <div className="kpi-tiles">
        <Tile
          label="Approval rate"
          value={formatRate(rate(t.approved, t.rejected))}
          delta={p ? pointsDelta(rate(t.approved, t.rejected), rate(p.approved, p.rejected), 'up', against) : undefined}
          caption="Approved of all attempts"
        />
        <Tile
          label="Approved payments"
          value={formatNumber(t.approved)}
          delta={p ? percentDelta(t.approved, p.approved, 'up', against) : undefined}
        />
        <Tile
          label="Rejected payments"
          value={formatNumber(t.rejected)}
          delta={p ? percentDelta(t.rejected, p.rejected, 'down', against) : undefined}
        />
        <Tile
          label="Checkout links created"
          value={formatNumber(f.created)}
          delta={f.previous ? percentDelta(f.created, f.previous.created, 'up', against) : undefined}
        />
        <Tile
          label="Link conversion"
          value={formatRate(safeRatio(f.approved, f.created))}
          caption="Links that ended in an approved payment"
        />
      </div>
      <SectionCard
        id="kpi-pay-trend"
        title="Approval rate over time"
        help="Buckets without any attempt are left blank."
        empty={attempts === 0 ? 'No payment attempts match these filters in this period.' : null}
      >
        <TrendBlock
          title="Approval rate"
          caption="Approval rate over time"
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          metric={{
            name: 'Approval rate',
            get: (x) => {
              const v = rate(x.approved, x.rejected);
              return v === null ? null : Math.round(v * 1000) / 10;
            },
            format: (v) => `${Math.round(v)}%`,
          }}
          extra={[
            { header: 'Approved', get: (x) => formatNumber(x.approved) },
            { header: 'Rejected', get: (x) => formatNumber(x.rejected) },
          ]}
          height={190}
        />
      </SectionCard>
      <SectionCard
        id="kpi-pay-reasons"
        title="Why payments were rejected"
        help="Neutral reasons, never raw issuer codes."
        empty={t.rejected === 0 && (p?.rejected ?? 0) === 0 ? 'No rejected payments in this period.' : null}
      >
        <BreakdownBlock
          title="Decline reasons"
          caption="Rejected payments by reason"
          first="Reason"
          columns={[
            { header: 'Rejected', align: 'right' },
            { header: 'Share', align: 'right' },
            { header: 'Comparison', align: 'right' },
          ]}
          rows={reasons}
        />
      </SectionCard>
      <SectionCard
        id="kpi-pay-split"
        title="Approval by method and card network"
        help="Which payment types are approved most often."
        empty={attempts === 0 ? 'Nothing to split yet.' : null}
      >
        <BreakdownBlock
          title="Payment method"
          caption="Approval by payment method"
          first="Method"
          columns={cols}
          rows={split(r.byMethod, methodName)}
        />
        <BreakdownBlock
          title="Card network"
          caption="Approval by card network"
          first="Network"
          columns={cols}
          rows={split(r.byBrand, brandName)}
        />
      </SectionCard>
      <SectionCard
        id="kpi-pay-funnel"
        title="Checkout links"
        help="What became of the links created in this period. Only the amount filter applies here."
        empty={f.created === 0 ? 'No checkout links were created in this period.' : null}
      >
        <dl className="kpi-funnel">
          {[
            ['Created', f.created],
            ['Still open', f.open],
            ['Expired unpaid', f.expired],
            ['Reached a payment attempt', f.attempted],
            ['Approved', f.approved],
            ['Declined', f.rejected],
          ].map(([k, v]) => (
            <div key={k as string}>
              <dt>{k}</dt>
              <dd className="num">
                {formatNumber(v as number)} <span className="muted">{share(v as number, f.created)}</span>
              </dd>
            </div>
          ))}
        </dl>
      </SectionCard>
    </>
  );
}

export function PaymentsTab() {
  const { query } = useKpiFilters();
  const q = useKpiReport('payments', query);
  return (
    <ReportFrame topic="payments" query={query} q={q}>
      {(r) => <PaymentsView r={r} />}
    </ReportFrame>
  );
}
