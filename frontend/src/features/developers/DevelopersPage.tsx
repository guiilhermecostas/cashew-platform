import { lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader, Spinner, Tabs } from '../../components/ui';
import { useDocumentTitle } from '../../lib/hooks';
import { DocsPanel } from './docs/DocsPanel';
import { KeysPanel } from './KeysPanel';
import { Quickstart } from './Quickstart';
import { WebhooksPanel } from './WebhooksPanel';

// The example project (about 40 KB of source text) is only downloaded when its tab is opened.
const ExamplePanel = lazy(() => import('./example/ExamplePanel'));

const TABS = ['keys', 'webhooks', 'docs', 'example'] as const;
type Tab = (typeof TABS)[number];

export function DevelopersPage() {
  useDocumentTitle('Developers');
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : 'keys';
  return (
    <>
      <PageHeader title="Developers" subtitle="API keys, webhooks and documentation to connect Cash.ew to your product." />
      <Tabs
        label="Developer sections"
        value={tab}
        onChange={(t) => setParams(t === 'keys' ? {} : { tab: t }, { replace: true })}
        items={[
          {
            id: 'keys',
            label: 'API keys',
            content: (
              <div className="stack stack-3">
                <KeysPanel />
                <Quickstart />
              </div>
            ),
          },
          { id: 'webhooks', label: 'Webhooks', content: <WebhooksPanel /> },
          { id: 'docs', label: 'Documentation', content: <DocsPanel /> },
          {
            id: 'example',
            label: 'Example project',
            content: (
              <Suspense fallback={<Spinner label="Loading the example project" />}>
                <ExamplePanel />
              </Suspense>
            ),
          },
        ]}
      />
    </>
  );
}
