import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { KpiReportMeta, KpiReportTopic } from '@cashew/shared';
import { Icon, Skeleton } from '../../components/ui';
import { ErrorState } from '../../components/ui/ErrorState';
import { dayLong } from './format';
import { csvHref, type ReportOf } from './reportApi';
import { msg, t } from '../../i18n';

const FILTER_NAME = { method: msg('Payment method'), brand: msg('Card network'), status: msg('Status'), amount: msg('Amount') } as const;

function Loading() {
  return (
    <div className="kpi-body" aria-busy="true" aria-label={t('Loading the report')}>
      <div className="kpi-tiles">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="kpi-tile">
            <Skeleton width={90} height={12} />
            <div style={{ marginTop: 8 }}>
              <Skeleton width={110} height={22} />
            </div>
          </div>
        ))}
      </div>
      {[240, 200].map((h, i) => (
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

/**
 * The frame every topic report sits in: what period (and comparison) it shows, the CSV export with the very same filters, a note for the filters this
 * topic cannot honour, and the loading / error / stale states. The numbers themselves are drawn by `children`.
 */
export function ReportFrame<T extends KpiReportTopic>({
  topic,
  query,
  q,
  children,
}: {
  topic: T;
  query: Record<string, string>;
  q: UseQueryResult<ReportOf<T>>;
  children: (r: ReportOf<T>) => ReactNode;
}) {
  const r = q.data;
  if (q.isError && !r)
    return (
      <ErrorState error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} title={t('We could not load this report')} />
    );
  if (!r) return <Loading />;
  const meta = (r as { meta: KpiReportMeta }).meta;
  const stale = q.isPlaceholderData || (q.isFetching && !!r);
  return (
    <div className={`kpi-body${stale ? ' is-stale' : ''}`} aria-busy={stale || undefined}>
      <div className="kpi-report-head">
        <p className="muted kpi-sub">
          {meta.comparison
            ? t('{from} – {to}, compared with {cfrom} – {cto}. Times in {zone}.', {
                from: dayLong(meta.period.from),
                to: dayLong(meta.period.to),
                cfrom: dayLong(meta.comparison.period.from),
                cto: dayLong(meta.comparison.period.to),
                zone: meta.timeZone,
              })
            : t('{from} – {to}. Times in {zone}.', { from: dayLong(meta.period.from), to: dayLong(meta.period.to), zone: meta.timeZone })}
        </p>
        <a className="btn btn-sm" href={csvHref(topic, query)} download>
          <Icon name="download" size={14} /> {t('Download CSV')}
        </a>
      </div>
      {meta.ignored.length > 0 && (
        <p className="kpi-note" role="note">
          {t('This report does not use: {filters}.', { filters: meta.ignored.map((i) => t(FILTER_NAME[i])).join(', ') })}
        </p>
      )}
      {q.isError && (
        <ErrorState
          error={q.error}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
          title={t('Showing the last numbers we loaded')}
          tone="warn"
        />
      )}
      {children(r)}
    </div>
  );
}
