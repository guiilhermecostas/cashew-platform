import { useRef, type KeyboardEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { msg, t } from '../../i18n';

/** The sub-tabs of the KPI page. `id` is the last part of the path: /kpi/<id>. */
export const KPI_TABS = [
  { id: 'overview', label: msg('Overview') },
  { id: 'sales', label: msg('Sales') },
  { id: 'payments', label: msg('Payments') },
  { id: 'refunds', label: msg('Refunds') },
  { id: 'customers', label: msg('Customers') },
  { id: 'payouts', label: msg('Payouts') },
  { id: 'fees', label: msg('Fees') },
  { id: 'compare', label: msg('Compare') },
] as const;
export type KpiTabId = (typeof KPI_TABS)[number]['id'];
export const isKpiTab = (v: string | undefined): v is KpiTabId => KPI_TABS.some((t) => t.id === v);

/**
 * WAI-ARIA tabs whose panels are routes: each tab is a real link (open in a new tab, copy the address, back / forward all work) and the filters in
 * the query string travel with it. Arrow keys, Home and End move between tabs and activate them, like the other tabs of the app.
 */
export function KpiTabs({ active }: { active: KpiTabId }) {
  const { search } = useLocation();
  const navigate = useNavigate();
  const refs = useRef<Partial<Record<KpiTabId, HTMLAnchorElement | null>>>({});
  const onKey = (e: KeyboardEvent) => {
    const i = KPI_TABS.findIndex((t) => t.id === active);
    let n = -1;
    if (e.key === 'ArrowRight') n = (i + 1) % KPI_TABS.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + KPI_TABS.length) % KPI_TABS.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = KPI_TABS.length - 1;
    if (n < 0) return;
    e.preventDefault();
    const next = KPI_TABS[n]!.id;
    navigate({ pathname: `/kpi/${next}`, search });
    refs.current[next]?.focus();
  };
  return (
    <div className="tabs kpi-tabs" role="tablist" aria-label={t('KPI sections')} data-keep-focus onKeyDown={onKey}>
      {KPI_TABS.map((tab) => (
        <Link
          key={tab.id}
          ref={(el) => {
            refs.current[tab.id] = el;
          }}
          id={`kpi-tab-${tab.id}`}
          role="tab"
          className="tab"
          to={{ pathname: `/kpi/${tab.id}`, search }}
          aria-selected={tab.id === active}
          aria-controls="kpi-panel"
          tabIndex={tab.id === active ? 0 : -1}
        >
          {t(tab.label)}
        </Link>
      ))}
    </div>
  );
}

/** `/kpi` (and any unknown `/kpi/...`) lands on the Overview, keeping the filters of the address. */
export function KpiIndexRedirect() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: '/kpi/overview', search }} replace />;
}
