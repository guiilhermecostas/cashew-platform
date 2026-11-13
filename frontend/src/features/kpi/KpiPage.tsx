import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CURRENCIES, KPI_RANGES, isCurrency, type Currency } from '@cashew/shared';
import { Button, Icon, Segmented, Skeleton } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { useDocumentTitle } from '../../lib/hooks';
import { useMode } from '../../lib/mode';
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
import './kpi.css';

const DEFINITIONS: Array<[string, string]> = [
  ['Approved payment', 'A payment that was charged successfully, including one refunded later. Unpaid checkout links are not payments.'],
  ['Gross / net volume', 'Gross is the sum of approved payments. Net is gross minus processing fees. Refunds are reported separately.'],
  ['Approval rate', 'Approved payments divided by approved plus rejected payments.'],
  ['Average ticket', 'Gross volume divided by the number of approved payments.'],
  [
    'Refund rate',
    'Amount refunded in the period divided by gross volume of the same period; refunds are counted on the day they were issued.',
  ],
  [
    'Periods and time zone',
    'The last N days of your local calendar, today included, compared with the N days before. Days and hours follow your browser time zone, including daylight saving.',
  ],
  ['Test and live', 'Numbers follow the Test / Live switch in the header and never mix.'],
];

function Loading() {
  return (
    <div className="kpi-body" aria-busy="true" aria-label="Loading KPIs">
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

/** KPI dashboard: sales, best days and hours, approvals, refunds, payouts and customers for the header's mode. */
export function KpiPage() {
  useDocumentTitle('KPI');
  const { mode } = useMode();
  const [params, setParams] = useSearchParams();
  const days = rangeToDays(params.get('range'));
  const currencyParam = params.get('currency');
  const currency: Currency = isCurrency(currencyParam) ? currencyParam : 'USD';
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
    <div className="kpi">
      <div className="kpi-head">
        <div>
          <h1>KPI</h1>
          <p className="muted kpi-sub">
            {r ? (
              <>
                {dayLong(r.period.from)} – {dayLong(r.period.to)}, compared with the previous {r.days} days. Times in {r.timeZone}.
              </>
            ) : (
              'Sales, payouts and customer patterns for the selected period.'
            )}
          </p>
        </div>
        <div className="kpi-controls">
          <Segmented
            label="Period"
            value={daysToRange(days)}
            onChange={(v) => set('range', v)}
            options={KPI_RANGES.map((x) => ({ value: x.key, label: x.key === '12m' ? '12 months' : x.key }))}
          />
          <Segmented
            label="Currency"
            value={currency}
            onChange={(v) => set('currency', v)}
            options={CURRENCIES.map((c) => ({ value: c, label: c }))}
          />
          <Button
            size="sm"
            leftIcon={<Icon name="download" size={14} />}
            disabled={!r || stale}
            onClick={() => r && downloadCsv(csvFilename(r), seriesToCsv(r))}
          >
            Download CSV
          </Button>
        </div>
      </div>

      {q.isError && !r ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title="We could not load your KPIs" />
      ) : !r ? (
        <Loading />
      ) : (
        <div className={`kpi-body${stale ? ' is-stale' : ''}`} aria-busy={stale || undefined}>
          {q.isError && (
            <ErrorState
              error={q.error}
              onRetry={() => void q.refetch()}
              retrying={q.isFetching}
              title="Showing the last numbers we loaded"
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
            <summary>How these numbers are calculated</summary>
            <dl>
              {DEFINITIONS.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <p className="muted small">
              Full definitions: <code>docs/kpi.md</code>
            </p>
          </details>
        </div>
      )}
    </div>
  );
}
