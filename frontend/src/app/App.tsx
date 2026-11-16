import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { RouterProvider } from 'react-router-dom';
import { Providers } from './providers';
import { createRouter } from './router';
import { Button, EmptyState } from '../components/ui';
import { t } from '../i18n';

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(_e: Error, _i: ErrorInfo) {
    /* never log user data; hook up error reporting here */
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main id="main" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <EmptyState
          icon="alert"
          title={t('Something went wrong')}
          description={t('An unexpected error occurred. Reloading usually fixes it.')}
          action={
            <Button variant="primary" onClick={() => window.location.reload()}>
              {t('Reload')}
            </Button>
          }
        />
      </main>
    );
  }
}

export function App() {
  const [router] = useState(createRouter);
  return (
    <ErrorBoundary>
      <Providers>
        <RouterProvider router={router} />
      </Providers>
    </ErrorBoundary>
  );
}
