import { Suspense } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { PageSpinner } from '../../components/ui';
import { useDocumentTitle } from '../../lib/hooks';
import { FilterBar } from './FilterBar';
import { KPI_TABS, KpiTabs, isKpiTab } from './KpiTabs';
import './kpi.css';
import { t } from '../../i18n';

/**
 * KPI: one page, organised by topic into sub-tabs that are routes (/kpi/overview, /kpi/sales, /kpi/payments, /kpi/refunds, /kpi/customers,
 * /kpi/payouts, /kpi/fees, /kpi/compare). Each tab is loaded on demand. Every tab but the Overview shares the filter bar, whose state lives in the URL.
 */
export function KpiPage() {
  const { pathname } = useLocation();
  const part = pathname.split('/')[2];
  const active = isKpiTab(part) ? part : 'overview';
  useDocumentTitle(`KPI · ${t(KPI_TABS.find((tab) => tab.id === active)!.label)}`);
  return (
    <div className="kpi">
      <div className="kpi-head">
        <div>
          <h1>{t('KPI')}</h1>
          <p className="muted kpi-sub">
            {t('Sales, payments, refunds, customers, payouts and fees, topic by topic, with comparisons and filters.')}
          </p>
        </div>
      </div>
      <KpiTabs active={active} />
      <div id="kpi-panel" role="tabpanel" aria-labelledby={`kpi-tab-${active}`} className="kpi-panel">
        {active !== 'overview' && <FilterBar />}
        <Suspense fallback={<PageSpinner />}>
          <Outlet />
        </Suspense>
      </div>
    </div>
  );
}
