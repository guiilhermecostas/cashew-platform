import { lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader, Spinner, Tabs } from '../../components/ui';
import { useAccess } from '../../lib/access';
import { useDocumentTitle } from '../../lib/hooks';
import { DocsPanel } from './docs/DocsPanel';
import { KeysPanel } from './KeysPanel';
import { PublicLinkRow } from './PublicLinkRow';
import { Quickstart } from './Quickstart';
import { WebhooksPanel } from './WebhooksPanel';
import { t } from '../../i18n';

// The example project (about 40 KB of source text) is only downloaded when its tab is opened.
const ExamplePanel = lazy(() => import('./example/ExamplePanel'));

const TABS = ['keys', 'webhooks', 'docs', 'example'] as const;
type Tab = (typeof TABS)[number];

export function DevelopersPage() {
  useDocumentTitle(t('Developers'));
  const { can } = useAccess();
  const [params, setParams] = useSearchParams();
  // Keys and webhooks are only offered to roles that include them (the documentation is public text and stays for everyone who opens the page).
  const available = TABS.filter((t) => (t === 'keys' ? can('api_keys:manage') : t === 'webhooks' ? can('webhooks:read') : true));
  const first: Tab = available[0] ?? 'docs';
  const raw = params.get('tab');
  const tab: Tab = available.includes(raw as Tab) ? (raw as Tab) : first;
  const items = [
    {
      id: 'keys',
      label: t('API keys'),
      content: (
        <div className="stack stack-3">
          <KeysPanel />
          <Quickstart />
        </div>
      ),
    },
    { id: 'webhooks', label: t('Webhooks'), content: <WebhooksPanel /> },
    {
      id: 'docs',
      label: t('Documentation'),
      content: (
        <div className="stack stack-3">
          <PublicLinkRow />
          <DocsPanel />
        </div>
      ),
    },
    {
      id: 'example',
      label: t('Example project'),
      content: (
        <Suspense fallback={<Spinner label={t('Loading the example project')} />}>
          <ExamplePanel />
        </Suspense>
      ),
    },
  ].filter((i) => available.includes(i.id as Tab));
  return (
    <>
      <PageHeader title={t('Developers')} subtitle={t('API keys, webhooks and documentation to connect Cash.ew to your product.')} />
      <Tabs
        label={t('Developer sections')}
        value={tab}
        onChange={(t) => setParams(t === first ? {} : { tab: t }, { replace: true })}
        items={items}
      />
    </>
  );
}
