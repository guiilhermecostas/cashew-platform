import { safeRatio, type KpiFeesReport } from '@cashew/shared';
import { formatNumber, money } from '../../../lib/format';
import { formatRate, percentDelta, pointsDelta } from '../format';
import { SectionCard, Tile, share } from '../parts';
import { BreakdownBlock, TrendBlock, againstText, axisMoney, methodName, percent, type BreakdownRow } from '../reportParts';
import { ReportFrame } from '../ReportFrame';
import { useKpiReport } from '../reportApi';
import { useKpiFilters } from '../useKpiFilters';
import { t, tn } from '../../../i18n';

function FeesView({ r }: { r: KpiFeesReport }) {
  const cur = r.meta.currency;
  const tot = r.totals.current;
  const p = r.totals.previous;
  const against = againstText(r.meta);
  const rateOf = (x: typeof tot) => safeRatio(x.fees, x.gross);
  const empty = tot.approved === 0 ? t('No approved payments match these filters in this period.') : null;
  const rows: BreakdownRow[] = r.byMethod.map((m) => ({
    key: m.key,
    label: methodName(m.key),
    value: m.fees,
    display: `${money(m.fees, cur)} · ${percent(safeRatio(m.fees, m.gross))}`,
    cells: [money(m.fees, cur), money(m.gross, cur), percent(safeRatio(m.fees, m.gross), 2), formatNumber(m.approved)],
  }));
  const parts = [
    { key: 'pct', label: t('Percentage part'), value: tot.percentagePart },
    { key: 'fixed', label: t('Fixed part'), value: tot.fixedPart },
    { key: 'untracked', label: t('Before rates were recorded'), value: tot.untracked },
  ];
  return (
    <>
      <div className="kpi-tiles">
        <Tile
          label={t('Fees paid')}
          value={money(tot.fees, cur)}
          delta={p ? percentDelta(tot.fees, p.fees, 'down', against) : undefined}
          caption={t('On approved payments')}
        />
        <Tile
          label={t('Effective rate')}
          value={formatRate(rateOf(tot), 2)}
          delta={p ? pointsDelta(rateOf(tot), rateOf(p), 'down', against) : undefined}
          caption={t('Fees of gross volume')}
        />
        <Tile label={t('Percentage part')} value={money(tot.percentagePart, cur)} caption={share(tot.percentagePart, tot.fees)} />
        <Tile label={t('Fixed part')} value={money(tot.fixedPart, cur)} caption={share(tot.fixedPart, tot.fees)} />
        <Tile
          label={t('Withdrawal fees')}
          value={money(r.withdrawals.fee, 'USD')}
          delta={
            r.withdrawals.previousFee !== null ? percentDelta(r.withdrawals.fee, r.withdrawals.previousFee, 'down', against) : undefined
          }
          caption={tn(r.withdrawals.count, '{count} withdrawal, in US dollars', '{count} withdrawals, in US dollars', {
            count: formatNumber(r.withdrawals.count),
          })}
        />
      </div>
      <SectionCard id="kpi-fee-trend" title={t('Fees over time')} help={t('Fees charged on approved payments per bucket.')} empty={empty}>
        <TrendBlock
          title={t('Fees')}
          caption={t('Fees over time')}
          meta={r.meta}
          current={r.series}
          compare={r.compareSeries}
          metric={{ name: t('Fees'), get: (x) => x.fees, format: axisMoney(cur) }}
          extra={[
            { header: t('Gross volume'), get: (x) => money(x.gross, cur) },
            { header: t('Effective rate'), get: (x) => percent(safeRatio(x.fees, x.gross), 2) },
          ]}
          height={190}
        />
      </SectionCard>
      <SectionCard
        id="kpi-fee-method"
        title={t('Fees by payment method')}
        help={t('What each method costs, and its effective rate.')}
        empty={empty}
      >
        <BreakdownBlock
          title={t('Payment method')}
          caption={t('Fees by payment method')}
          first="Method"
          columns={[
            { header: t('Fees'), align: 'right' },
            { header: t('Gross volume'), align: 'right' },
            { header: t('Effective rate'), align: 'right' },
            { header: t('Payments'), align: 'right' },
          ]}
          rows={rows}
        />
      </SectionCard>
      <SectionCard
        id="kpi-fee-split"
        title={t('What the fees are made of')}
        help={t('The rate in force when each payment was made is stored with it: changing your rates never rewrites the past.')}
        empty={empty}
      >
        <dl className="kpi-funnel">
          {parts.map((x) => (
            <div key={x.key}>
              <dt>{x.label}</dt>
              <dd className="num">
                {money(x.value, cur)} <span className="muted">{share(x.value, tot.fees)}</span>
              </dd>
            </div>
          ))}
        </dl>
      </SectionCard>
    </>
  );
}

export function FeesTab() {
  const { query } = useKpiFilters();
  const q = useKpiReport('fees', query);
  return (
    <ReportFrame topic="fees" query={query} q={q}>
      {(r) => <FeesView r={r} />}
    </ReportFrame>
  );
}
