import { lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Spinner, Tabs } from '../../components/ui';
import { t } from '../../i18n';
import { DocsPanel } from './docs/DocsPanel';
import { DocsPlacementContext } from './docs/context';

// The example projects (about 60 KB of source text) are only downloaded when their tab is opened.
const ExamplePanel = lazy(() => import('./example/ExamplePanel'));

/**
 * The public documentation (`/docs`): the same Documentation and Example project tabs as the dashboard, for people who are not signed in. `?tab=example`
 * selects the second tab; the open topic keeps the `?doc=<topic>#<section>` address of the dashboard. It makes no API call: the examples are the test-mode ones and
 * everything that needs an account is a sign-in link (see `DocsPlacement`).
 */
export default function PublicDocsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'example' ? 'example' : 'docs';
  return (
    <DocsPlacementContext.Provider value="public">
      <Tabs
        label={t('Documentation sections')}
        value={tab}
        onChange={(id) => setParams(id === 'docs' ? {} : { tab: id }, { replace: true })}
        items={[
          { id: 'docs', label: t('Documentation'), content: <DocsPanel /> },
          {
            id: 'example',
            label: t('Example project'),
            content: (
              <Suspense fallback={<Spinner label={t('Loading the example project')} />}>
                <ExamplePanel />
              </Suspense>
            ),
          },
        ]}
      />
    </DocsPlacementContext.Provider>
  );
}
