import { KPI_DECLINE_LABELS, safeRatio, type KpiBrand, type KpiReport } from '@cashew/shared';
import { ChartLegend, HBars, LineChart } from '../../../components/charts';
import { formatNumber, money } from '../../../lib/format';
import { MethodLogo } from '../../payments/MethodLogo';
import { dayLong, dayMs, dayShort, formatRate } from '../format';
import { ChartBlock, SectionCard, share } from '../parts';

const BRAND_NAME: Record<KpiBrand, string> = { visa: 'Visa', mastercard: 'Mastercard', other: 'Other methods' };
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Approval rate over time, why payments were rejected (neutral reasons) and how each card network performs. */
export function ApprovalSection({ r }: { r: KpiReport }) {
  const cur = r.currency;
  const t = r.totals.current;
  const processed = t.approved + t.rejected;
  const unit = r.granularity === 'week' ? 'week' : 'day';
  const rates = r.series.map((s) => {
    const x = safeRatio(s.approved, s.approved + s.rejected);
    return x === null ? null : Math.round(x * 1000) / 10;
  });
  const series = [{ name: 'Approval rate', values: rates, area: false }];

  return (
    <SectionCard
      id="kpi-approval"
      title="Approval and declines"
      help="How many payment attempts are approved, and what stands in the way of the rest."
      empty={processed === 0 ? 'No payment attempts in this period.' : null}
    >
      <ChartBlock
        title={`Approval rate per ${unit}`}
        caption={`Approval rate per ${unit}`}
        note={`${unit === 'week' ? 'Weeks' : 'Days'} without any attempt are left blank.`}
        columns={[
          { header: unit === 'week' ? 'Week starting' : 'Day' },
          { header: 'Approved', align: 'right' },
          { header: 'Rejected', align: 'right' },
          { header: 'Approval rate', align: 'right' },
        ]}
        rows={r.series.map((s) => [
          dayLong(s.date),
          formatNumber(s.approved),
          formatNumber(s.rejected),
          formatRate(safeRatio(s.approved, s.approved + s.rejected)),
        ])}
      >
        <LineChart
          x={r.series.map((s) => dayMs(s.date))}
          height={180}
          yMax={100}
          series={series}
          formatY={(v) => `${Math.round(v)}%`}
          formatX={(x) => dayShort(isoDay(x))}
          formatTitle={(x) => dayLong(isoDay(x))}
          ariaLabel={`Approval rate per ${unit}. Overall ${formatRate(safeRatio(t.approved, processed))}.`}
        />
        <ChartLegend series={series} />
      </ChartBlock>

      <div className="kpi-cols">
        <ChartBlock
          title="Why payments were rejected"
          caption="Rejected payments by reason"
          columns={[
            { header: 'Reason' },
            { header: 'Payments', align: 'right' },
            { header: 'Share', align: 'right' },
            { header: 'Amount', align: 'right' },
          ]}
          rows={r.declines.reasons.map((x) => [
            KPI_DECLINE_LABELS[x.reason],
            formatNumber(x.count),
            share(x.count, t.rejected),
            money(x.amount, cur),
          ])}
        >
          {r.declines.reasons.length === 0 ? (
            <p className="kpi-empty">No rejected payments in this period.</p>
          ) : (
            <HBars
              ariaLabel="Rejected payments by reason"
              max={r.declines.reasons[0]!.count}
              rows={r.declines.reasons.map((x) => ({
                label: KPI_DECLINE_LABELS[x.reason],
                value: x.count,
                color: 'var(--s2)',
                display: (
                  <>
                    {formatNumber(x.count)} <span className="muted small">· {share(x.count, t.rejected)}</span>
                  </>
                ),
              }))}
            />
          )}
        </ChartBlock>

        <ChartBlock
          title="By card brand"
          caption="Approved and rejected payments by card brand"
          columns={[
            { header: 'Brand' },
            { header: 'Approved', align: 'right' },
            { header: 'Rejected', align: 'right' },
            { header: 'Approval rate', align: 'right' },
            { header: 'Approved volume', align: 'right' },
            { header: 'Rejected volume', align: 'right' },
          ]}
          rows={r.declines.brands.map((b) => [
            BRAND_NAME[b.brand],
            formatNumber(b.approved),
            formatNumber(b.rejected),
            formatRate(safeRatio(b.approved, b.approved + b.rejected)),
            money(b.approvedAmount, cur),
            money(b.rejectedAmount, cur),
          ])}
        >
          <ul className="kpi-brands" aria-label="Approved and rejected payments by card brand">
            {r.declines.brands.map((b) => {
              const n = b.approved + b.rejected;
              return (
                <li key={b.brand}>
                  <div className="kpi-brand-name">
                    {b.brand !== 'other' && <MethodLogo method="card" brand={b.brand} size="sm" />}
                    <b>{BRAND_NAME[b.brand]}</b>
                    <span className="muted small num">{formatRate(safeRatio(b.approved, n))} approved</span>
                  </div>
                  <div className="kpi-split" aria-hidden="true">
                    <i style={{ width: `${n ? (b.approved / n) * 100 : 0}%`, background: 'var(--s1)' }} />
                    <i style={{ width: `${n ? (b.rejected / n) * 100 : 0}%`, background: 'var(--s2)' }} />
                  </div>
                  <div className="kpi-brand-nums num">
                    <span>
                      <i style={{ background: 'var(--s1)' }} /> {formatNumber(b.approved)} approved · {money(b.approvedAmount, cur)}
                    </span>
                    <span>
                      <i style={{ background: 'var(--s2)' }} /> {formatNumber(b.rejected)} rejected · {money(b.rejectedAmount, cur)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </ChartBlock>
      </div>
    </SectionCard>
  );
}
