import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { KPI_RANGES, isCurrency, type Currency } from '@cashew/shared';
import { Button, Icon, Segmented, Skeleton } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { useMode } from '../../lib/mode';
import { useOfferedCurrencies } from '../home/useOfferedCurrencies';
import { useKpi } from './api';
import { csvFilename, downloadCsv, seriesToCsv } from './csv';
import { dayLong, daysToRange, detectTimeZone, rangeToDays } from './format';
import { ApprovalSection } from './sections/ApprovalSection';
import { CustomersSection } from './sections/CustomersSection';
import { DaysSection } from './sections/DaysSection';
import { HoursSection } from './sections/HoursSection';
import { InsightsSection } from './sections/InsightsSection';
import { PayoutsSection } from './sections/PayoutsSection';
import { RefundsSection } from './sections/RefundsSection';
import { SalesSection } from './sections/SalesSection';
import { SummarySection } from './sections/SummarySection';
import { msg, rich, t } from '../../i18n';

const DEFINITIONS: Array<[string, string]> = [
  [
    msg('Approved payment'),
    msg('A payment that was charged successfully, including one refunded later. Unpaid checkout links are not payments.'),
  ],
  [
    msg('Gross / net volume'),
    msg('Gross is the sum of approved payments. Net is gross minus processing fees. Refunds are reported separately.'),
  ],
  [msg('Approval rate'), msg('Approved payments divided by approved plus rejected payments.')],
  [msg('Average ticket'), msg('Gross volume divided by the number of approved payments.')],
  [
    msg('Refund rate'),
    msg('Amount refunded in the period divided by gross volume of the same period; refunds are counted on the day they were issued.'),
  ],
  [
    msg('Periods and time zone'),
    msg(
      'The last N days of your local calendar, today included, compared with the N days before. Days and hours follow your browser time zone, including daylight saving.',
    ),
  ],
  [msg('Test and live'), msg('Numbers follow the Test / Live switch in the header and never mix.')],
];

function Loading() {
  return (
    <div className="kpi-body" aria-busy="true" aria-label={t('Loading KPIs')}>
      <SummarySection r={undefined} loading />
      {[260, 220, 200].map((h, i) => (
        <div key={i} className="card kpi-sec">
          <Skeleton width={180} height={16} />
          <div style={{ marginTop: 12 }}>
            <Skeleton height={h} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** KPI > Overview: sales, best days and hours, approvals, refunds, payouts and customers for the header's mode, with its own period and currency switches. */
export function OverviewTab() {
  const { mode } = useMode();
  const [params, setParams] = useSearchParams();
  const days = rangeToDays(params.get('range'));
  const currencyParam = params.get('currency');
  const currency: Currency = isCurrency(currencyParam) ? currencyParam : 'USD';
  const currencies = useOfferedCurrencies(currency);
  const tz = useMemo(detectTimeZone, []);
  const q = useKpi(mode, days, currency, tz);
  const r = q.data;
  const stale = q.isPlaceholderData || (q.isFetching && !!r && (r.days !== days || r.currency !== currency || r.mode !== mode));

  const set = (key: 'range' | 'currency', value: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.set(key, value);
        return n;
      },
      { replace: true },
    );

  return (
    <>
      <div className="kpi-head">
        <div>
          <p className="muted kpi-sub">
            {r ? (
              <>
                {t('{from} – {to}, compared with the previous {days} days. Times in {zone}.', {
                  from: dayLong(r.period.from),
                  to: dayLong(r.period.to),
                  days: r.days,
                  zone: r.timeZone,
                })}
              </>
            ) : (
              t('Sales, payouts and customer patterns for the selected period.')
            )}
          </p>
        </div>
        <div className="kpi-controls">
          <Segmented
            label={t('Period')}
            value={daysToRange(days)}
            onChange={(v) => set('range', v)}
            options={KPI_RANGES.map((x) => ({ value: x.key, label: x.key === '12m' ? t('12 months') : x.key }))}
          />
          <Segmented
            label={t('Currency')}
            value={currency}
            onChange={(v) => set('currency', v)}
            options={currencies.map((c) => ({ value: c, label: c }))}
          />
          <Button
            size="sm"
            leftIcon={<Icon name="download" size={14} />}
            disabled={!r || stale}
            onClick={() => r && downloadCsv(csvFilename(r), seriesToCsv(r))}
          >
            {t('Download CSV')}
          </Button>
        </div>
      </div>

      {q.isError && !r ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title={t('We could not load your KPIs')} />
      ) : !r ? (
        <Loading />
      ) : (
        <div className={`kpi-body${stale ? ' is-stale' : ''}`} aria-busy={stale || undefined}>
          {q.isError && (
            <ErrorState
              error={q.error}
              onRetry={() => void q.refetch()}
              retrying={q.isFetching}
              title={t('Showing the last numbers we loaded')}
              tone="warn"
            />
          )}
          <SummarySection r={r} loading={false} />
          <InsightsSection r={r} />
          <SalesSection r={r} />
          <DaysSection r={r} />
          <HoursSection r={r} />
          <ApprovalSection r={r} />
          <RefundsSection r={r} />
          <PayoutsSection r={r} />
          <CustomersSection r={r} />
          <details className="card kpi-sec kpi-defs">
            <summary>{t('How these numbers are calculated')}</summary>
            <dl>
              {DEFINITIONS.map(([k, v]) => (
                <div key={k}>
                  <dt>{t(k)}</dt>
                  <dd>{t(v)}</dd>
                </div>
              ))}
            </dl>
            <p className="muted small">{rich('Full definitions: <code>docs/kpi.md</code>', { code: (c) => <code>{c}</code> })}</p>
          </details>
        </div>
      )}
    </>
  );
}
