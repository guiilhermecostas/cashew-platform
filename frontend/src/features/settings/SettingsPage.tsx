import { useSearchParams } from 'react-router-dom';
import { PageHeader, Tabs } from '../../components/ui';
import { useDocumentTitle } from '../../lib/hooks';
import { ActivityPanel } from './ActivityPanel';
import { ChangePasswordCard } from './ChangePasswordCard';
import { MarketingPreferenceCard } from './MarketingPreferenceCard';
import { PayoutAccountsPanel } from './PayoutAccountsPanel';
import { PricingPanel } from './PricingPanel';
import { ProfilePanel } from './ProfilePanel';
import { SessionsCard } from './SessionsCard';
import { TwoFactorCard } from './TwoFactorCard';
import './settings.css';

const TABS = ['profile', 'security', 'payouts', 'pricing', 'activity'] as const;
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
  const raw = params.get('tab');
  const tab: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : 'profile';
  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="Your profile, the security of your account, where your payouts go and what you pay per payment."
      />
      <Tabs
        label="Settings sections"
        value={tab}
        onChange={(t) => setParams(t === 'profile' ? {} : { tab: t }, { replace: true })}
        items={[
          {
            id: 'profile',
            label: 'Profile',
            content: (
              <>
                <ProfilePanel />
                <MarketingPreferenceCard />
              </>
            ),
          },
          { id: 'security', label: 'Security', content: <SecurityPanel /> },
          { id: 'payouts', label: 'Payouts', content: <PayoutAccountsPanel /> },
          { id: 'pricing', label: 'Pricing', content: <PricingPanel /> },
          { id: 'activity', label: 'Activity', content: <ActivityPanel /> },
        ]}
      />
    </>
  );
}
