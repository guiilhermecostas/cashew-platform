import { safeRatio, type KpiPaymentsReport } from '@cashew/shared';
import { formatNumber } from '../../../lib/format';
import { formatRate, percentDelta, pointsDelta } from '../format';
import { SectionCard, Tile, share } from '../parts';
import { BreakdownBlock, TrendBlock, againstText, brandName, methodName, type BreakdownRow } from '../reportParts';
import { ReportFrame } from '../ReportFrame';
import { useKpiReport } from '../reportApi';
import { useKpiFilters } from '../useKpiFilters';
import { t, tc } from '../../../i18n';
import { declineLabel } from '../sharedTexts';

const rate = (a: number, r: number) => safeRatio(a, a + r);

function PaymentsView({ r }: { r: KpiPaymentsReport }) {
  const tot = r.totals.current;
  const p = r.totals.previous;
  const against = againstText(r.meta);
  const f = r.funnel;
  const attempts = tot.approved + tot.rejected;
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
    { header: tc('count', 'Approved'), align: 'right' as const },
    { header: tc('count', 'Rejected'), align: 'right' as const },
    { header: t('Approval rate'), align: 'right' as const },
    { header: t('vs comparison'), align: 'right' as const },
  ];
  const reasons: BreakdownRow[] = r.reasons.map((x) => ({
    key: x.reason,
    label: declineLabel(x.reason),
    value: x.count,
    display: `${formatNumber(x.count)} · ${share(x.count, tot.rejected)}`,
    cells: [formatNumber(x.count), share(x.count, tot.rejected), x.previousCount === null ? '—' : formatNumber(x.previousCount)],
  }));
  return (
    <>
      <div className="kpi-tiles">
        <Tile
          label={t('Approval rate')}
          value={formatRate(rate(tot.approved, tot.rejected))}
          delta={p ? pointsDelta(rate(tot.approved, tot.rejected), rate(p.approved, p.rejected), 'up', against) : undefined}
          caption={t('Approved of all attempts')}
        />
        <Tile
          label={t('Approved payments')}
          value={formatNumber(tot.approved)}
          delta={p ? percentDelta(tot.approved, p.approved, 'up', against) : undefined}
        />
        <Tile
          label={t('Rejected payments')}
          value={formatNumber(tot.rejected)}
          delta={p ? percentDelta(tot.rejected, p.rejected, 'down', against) : undefined}
        />
        <Tile
          label={t('Checkout links created')}
          value={formatNumber(f.created)}
          delta={f.previous ? percentDelta(f.created, f.previous.created, 'up', against) : undefined}
        />
        <Tile
          label={t('Link conversion')}
          value={formatRate(safeRatio(f.approved, f.created))}
          caption={t('Links that ended in an approved payment')}
        />
      </div>
      <SectionCard
        id="kpi-pay-trend"
        title={t('Approval rate over time')}
        help={t('Buckets without any attempt are left blank.')}
        empty={attempts === 0 ? t('No payment attempts match these filters in this period.') : null}
      >
        <TrendBlock
          title={t('Approval rate')}
          caption={t('Approval rate over time')}
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          metric={{
            name: t('Approval rate'),
            get: (x) => {
              const v = rate(x.approved, x.rejected);
              return v === null ? null : Math.round(v * 1000) / 10;
            },
            format: (v) => `${Math.round(v)}%`,
          }}
          extra={[
            { header: tc('count', 'Approved'), get: (x) => formatNumber(x.approved) },
            { header: tc('count', 'Rejected'), get: (x) => formatNumber(x.rejected) },
          ]}
          height={190}
        />
      </SectionCard>
      <SectionCard
        id="kpi-pay-reasons"
        title={t('Why payments were rejected')}
        help={t('Neutral reasons, never raw issuer codes.')}
        empty={tot.rejected === 0 && (p?.rejected ?? 0) === 0 ? t('No rejected payments in this period.') : null}
      >
        <BreakdownBlock
          title={t('Decline reasons')}
          caption={t('Rejected payments by reason')}
          first="Reason"
          columns={[
            { header: tc('count', 'Rejected'), align: 'right' },
            { header: t('Share'), align: 'right' },
            { header: t('Comparison'), align: 'right' },
          ]}
          rows={reasons}
        />
      </SectionCard>
      <SectionCard
        id="kpi-pay-split"
        title={t('Approval by method and card network')}
        help={t('Which payment types are approved most often.')}
        empty={attempts === 0 ? t('Nothing to split yet.') : null}
      >
        <BreakdownBlock
          title={t('Payment method')}
          caption={t('Approval by payment method')}
          first="Method"
          columns={cols}
          rows={split(r.byMethod, methodName)}
        />
        <BreakdownBlock
          title={t('Card network')}
          caption={t('Approval by card network')}
          first="Network"
          columns={cols}
          rows={split(r.byBrand, brandName)}
        />
      </SectionCard>
      <SectionCard
        id="kpi-pay-funnel"
        title={t('Checkout links')}
        help={t('What became of the links created in this period. Only the amount filter applies here.')}
        empty={f.created === 0 ? t('No checkout links were created in this period.') : null}
      >
        <dl className="kpi-funnel">
          {[
            [tc('links', 'Created'), f.created],
            [t('Still open'), f.open],
            [t('Expired unpaid'), f.expired],
            [t('Reached a payment attempt'), f.attempted],
            [tc('links', 'Approved'), f.approved],
            [tc('links', 'Declined'), f.rejected],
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
