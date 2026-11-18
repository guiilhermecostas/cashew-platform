import { NavLink } from 'react-router-dom';
import { msg, t } from '../../i18n';
import './engagement.css';

/** Marketing's sub-tabs. A new section is one more entry here and one more route in AdminApp. */
const TABS = [
  { to: '/admin/marketing/campaigns', label: msg('Campaigns') },
  { to: '/admin/marketing/limits', label: msg('Sending limits') },
] as const;

export function MarketingTabs() {
  return (
    <nav className="adm-tabs" aria-label={t('Marketing sections')}>
      {TABS.map((tab) => (
        <NavLink key={tab.to} to={tab.to}>
          {t(tab.label)}
        </NavLink>
      ))}
    </nav>
  );
}
