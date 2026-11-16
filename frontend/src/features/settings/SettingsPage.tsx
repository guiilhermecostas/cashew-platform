import { useSearchParams } from 'react-router-dom';
import { PageHeader, Tabs } from '../../components/ui';
import { useAccess } from '../../lib/access';
import { useDocumentTitle } from '../../lib/hooks';
import { TeamPanel } from '../team/TeamPanel';
import { ActivityPanel } from './ActivityPanel';
import { ChangePasswordCard } from './ChangePasswordCard';
import { PayoutAccountsPanel } from './PayoutAccountsPanel';
import { PricingPanel } from './PricingPanel';
import { ProfilePanel } from './ProfilePanel';
import { SessionsCard } from './SessionsCard';
import { TwoFactorCard } from './TwoFactorCard';
import './settings.css';

const TABS = ['profile', 'security', 'payouts', 'team', 'pricing', 'activity'] as const;
type Tab = (typeof TABS)[number];

function SecurityPanel() {
  return (
    <div className="settings">
      <ChangePasswordCard />
      <TwoFactorCard />
      <SessionsCard />
    </div>
  );
}

export function SettingsPage() {
  useDocumentTitle('Settings');
  const [params, setParams] = useSearchParams();
  const { can } = useAccess();
  // Tabs the person's role does not include are not offered (and a link to one falls back to Profile): their requests would only be refused.
  const available = TABS.filter((t) => (t === 'payouts' ? can('wallets:read') : t === 'team' ? can('team:manage') : true));
  const raw = params.get('tab');
  const tab: Tab = available.includes(raw as Tab) ? (raw as Tab) : 'profile';
  return (
    <>
      <PageHeader
        title="Settings"
        subtitle={
          can('team:manage')
            ? 'Your profile, the security of your account, where your payouts go, who has access and what you pay per payment.'
            : 'Your profile, the security of your account and what you pay per payment.'
        }
      />
      <Tabs
        label="Settings sections"
        value={tab}
        onChange={(t) => setParams(t === 'profile' ? {} : { tab: t }, { replace: true })}
        items={[
          {
            id: 'profile',
            label: 'Profile',
            content: <ProfilePanel />,
          },
          { id: 'security', label: 'Security', content: <SecurityPanel /> },
          { id: 'payouts', label: 'Payouts', content: <PayoutAccountsPanel /> },
          { id: 'team', label: 'Team', content: <TeamPanel /> },
          { id: 'pricing', label: 'Pricing', content: <PricingPanel /> },
          { id: 'activity', label: 'Activity', content: <ActivityPanel /> },
        ].filter((i) => available.includes(i.id as Tab))}
      />
    </>
  );
}
