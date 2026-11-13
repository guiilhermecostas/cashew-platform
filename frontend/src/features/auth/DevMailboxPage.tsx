import { useQuery } from '@tanstack/react-query';
import { Banner, Button, Card, EmptyState, PageHeader, PageSpinner } from '../../components/ui';
import { SkipLink } from '../../components/SkipLink';
import { Brand } from '../../components/Brand';
import { useDocumentTitle } from '../../lib/hooks';
import { devMailbox } from './api';
import { DevMailCard } from './DevMailCard';

/** Development only: the API's fake outbox, so verification / reset links can be clicked. */
export function DevMailboxPage() {
  useDocumentTitle('Dev mailbox');
  const q = useQuery({ queryKey: ['dev-mailbox'], queryFn: devMailbox, refetchInterval: 4000 });
  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)' }}>
      <SkipLink />
      <div className="row" style={{ padding: '16px 24px', borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}>
        <Brand to="/" />
        <span className="badge badge-warn">Development only</span>
      </div>
      <main id="main" tabIndex={-1} style={{ maxWidth: 860, margin: '0 auto', padding: '32px 16px 80px', outline: 'none' }}>
        <PageHeader
          title="Dev mailbox"
          subtitle="Emails the API would send (verification, password reset). Refreshes every few seconds."
          actions={
            <Button size="sm" onClick={() => void q.refetch()} loading={q.isFetching && !q.isPending}>
              Refresh
            </Button>
          }
        />
        {q.isPending && <PageSpinner />}
        {q.isError && <Banner tone="bad">Could not load the mailbox. Is the API running in development mode?</Banner>}
        {q.data && q.data.data.length === 0 && (
          <Card>
            <EmptyState title="No emails yet" description="Sign up or request a password reset and the message will appear here." />
          </Card>
        )}
        <div className="stack">
          {q.data?.data.map((m) => (
            <DevMailCard key={m.id} mail={m} />
          ))}
        </div>
      </main>
    </div>
  );
}
