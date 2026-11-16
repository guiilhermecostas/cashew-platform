import { safeRatio, type KpiReport } from '@cashew/shared';
import { ChartLegend, HBars, LineChart } from '../../../components/charts';
import { formatNumber, money } from '../../../lib/format';
import { MethodLogo } from '../../payments/MethodLogo';
import { dayLong, dayMs, dayShort, formatRate } from '../format';
import { ChartBlock, SectionCard, share } from '../parts';
import { t, tc } from '../../../i18n';
import { BRAND_LABEL } from '../filters';
import { declineLabel } from '../sharedTexts';

const isoDay = (tot: number) => new Date(tot).toISOString().slice(0, 10);

/** Approval rate over time, why payments were rejected (neutral reasons) and how each card network performs. */
export function ApprovalSection({ r }: { r: KpiReport }) {
  const cur = r.currency;
  const tot = r.totals.current;
  const processed = tot.approved + tot.rejected;
  const unit = r.granularity === 'week' ? 'week' : 'day';
  const rates = r.series.map((s) => {
    const x = safeRatio(s.approved, s.approved + s.rejected);
    return x === null ? null : Math.round(x * 1000) / 10;
  });
  const series = [{ name: t('Approval rate'), values: rates, area: false }];

  return (
    <SectionCard
      id="kpi-approval"
      title={t('Approval and declines')}
      help={t('How many payment attempts are approved, and what stands in the way of the rest.')}
      empty={processed === 0 ? t('No payment attempts in this period.') : null}
    >
      <ChartBlock
        title={unit === 'week' ? t('Approval rate per week') : t('Approval rate per day')}
        caption={unit === 'week' ? t('Approval rate per week') : t('Approval rate per day')}
        note={unit === 'week' ? t('Weeks without any attempt are left blank.') : t('Days without any attempt are left blank.')}
        columns={[
          { header: unit === 'week' ? t('Week starting') : t('Day') },
          { header: tc('count', 'Approved'), align: 'right' },
          { header: tc('count', 'Rejected'), align: 'right' },
          { header: t('Approval rate'), align: 'right' },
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
          ariaLabel={
            unit === 'week'
              ? t('Approval rate per week. Overall {rate}.', { rate: formatRate(safeRatio(tot.approved, processed)) })
              : t('Approval rate per day. Overall {rate}.', { rate: formatRate(safeRatio(tot.approved, processed)) })
          }
        />
        <ChartLegend series={series} />
      </ChartBlock>

      <div className="kpi-cols">
        <ChartBlock
          title={t('Why payments were rejected')}
          caption={t('Rejected payments by reason')}
          columns={[
            { header: t('Reason') },
            { header: t('Payments'), align: 'right' },
            { header: t('Share'), align: 'right' },
            { header: t('Amount'), align: 'right' },
          ]}
          rows={r.declines.reasons.map((x) => [
            declineLabel(x.reason),
            formatNumber(x.count),
            share(x.count, tot.rejected),
            money(x.amount, cur),
          ])}
        >
          {r.declines.reasons.length === 0 ? (
            <p className="kpi-empty">{t('No rejected payments in this period.')}</p>
          ) : (
            <HBars
              ariaLabel={t('Rejected payments by reason')}
              max={r.declines.reasons[0]!.count}
              rows={r.declines.reasons.map((x) => ({
                label: declineLabel(x.reason),
                value: x.count,
                color: 'var(--s2)',
                display: (
                  <>
                    {formatNumber(x.count)} <span className="muted small">· {share(x.count, tot.rejected)}</span>
                  </>
                ),
              }))}
            />
          )}
        </ChartBlock>

        <ChartBlock
          title={t('By card brand')}
          caption={t('Approved and rejected payments by card brand')}
          columns={[
            { header: t('Brand') },
            { header: tc('count', 'Approved'), align: 'right' },
            { header: tc('count', 'Rejected'), align: 'right' },
            { header: t('Approval rate'), align: 'right' },
            { header: t('Approved volume'), align: 'right' },
            { header: t('Rejected volume'), align: 'right' },
          ]}
          rows={r.declines.brands.map((b) => [
            BRAND_LABEL[b.brand],
            formatNumber(b.approved),
            formatNumber(b.rejected),
            formatRate(safeRatio(b.approved, b.approved + b.rejected)),
            money(b.approvedAmount, cur),
            money(b.rejectedAmount, cur),
          ])}
        >
          <ul className="kpi-brands" aria-label={t('Approved and rejected payments by card brand')}>
            {r.declines.brands.map((b) => {
              const n = b.approved + b.rejected;
              return (
                <li key={b.brand}>
                  <div className="kpi-brand-name">
                    {b.brand !== 'other' && <MethodLogo method="card" brand={b.brand} size="sm" />}
                    <b>{BRAND_LABEL[b.brand]}</b>
                    <span className="muted small num">{t('{rate} approved', { rate: formatRate(safeRatio(b.approved, n)) })}</span>
                  </div>
                  <div className="kpi-split" aria-hidden="true">
                    <i style={{ width: `${n ? (b.approved / n) * 100 : 0}%`, background: 'var(--s1)' }} />
                    <i style={{ width: `${n ? (b.rejected / n) * 100 : 0}%`, background: 'var(--s2)' }} />
                  </div>
                  <div className="kpi-brand-nums num">
                    <span>
                      <i style={{ background: 'var(--s1)' }} />{' '}
                      {t('{count} approved · {amount}', { count: formatNumber(b.approved), amount: money(b.approvedAmount, cur) })}
                    </span>
                    <span>
                      <i style={{ background: 'var(--s2)' }} />{' '}
                      {t('{count} rejected · {amount}', { count: formatNumber(b.rejected), amount: money(b.rejectedAmount, cur) })}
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
