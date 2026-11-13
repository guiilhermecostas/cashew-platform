import { EmptyState, LinkButton } from '../components/ui';
import { Brand } from '../components/Brand';
import { useDocumentTitle } from '../lib/hooks';

export function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <main id="main" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div style={{ display: 'grid', justifyItems: 'center', gap: 8 }}>
        <Brand to="/" />
        <EmptyState
          icon="alert"
          title="We can't find that page"
          description="The link may be broken, or the page may have moved."
          action={
            <LinkButton to="/" variant="primary">
              Back to Cash.ew
            </LinkButton>
          }
        />
      </div>
    </main>
  );
}
