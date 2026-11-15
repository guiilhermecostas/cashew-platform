import { NavLink } from 'react-router-dom';
import './engagement.css';

/** Marketing's sub-tabs. A new section is one more entry here and one more route in AdminApp. */
const TABS = [
  { to: '/admin/marketing/campaigns', label: 'Campaigns' },
  { to: '/admin/marketing/limits', label: 'Sending limits' },
] as const;

export function MarketingTabs() {
  return (
    <nav className="adm-tabs" aria-label="Marketing sections">
      {TABS.map((t) => (
        <NavLink key={t.to} to={t.to}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}
