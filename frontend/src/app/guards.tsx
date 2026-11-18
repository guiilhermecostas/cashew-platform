import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { PageSpinner } from '../components/ui';
import { safeNext } from '../lib/nav';
import { ModeProvider } from '../lib/mode';
import { useSession } from '../lib/session';
import { t } from '../i18n';

const FullScreenSpinner = () => (
  <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
    <PageSpinner label={t('Loading Cash.ew…')} />
  </div>
);

/** Signed-out visitors go to /login?next=<where they were headed>. Wraps every authenticated route. */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const { status } = useSession();
  const location = useLocation();
  if (status === 'loading') return <FullScreenSpinner />;
  if (status === 'anonymous') {
    const next = location.pathname + location.search;
    const target = next === '/' || next === '/home' ? '/login' : `/login?next=${encodeURIComponent(next)}`;
    return <Navigate to={target} replace />;
  }
  return <ModeProvider>{children ?? <Outlet />}</ModeProvider>;
}

/** Login / signup / forgot-password: signed-in users are sent on to their destination. */
export function GuestOnly({ children }: { children?: ReactNode }) {
  const { status } = useSession();
  const location = useLocation();
  if (status === 'loading') return <FullScreenSpinner />;
  if (status === 'authenticated') return <Navigate to={safeNext(new URLSearchParams(location.search).get('next'))} replace />;
  return <>{children ?? <Outlet />}</>;
}

/** "/" → /home when signed in, the landing page (/welcome) otherwise. Replaces the entry: Back never returns to a redirect. */
export function IndexRedirect() {
  const { status } = useSession();
  if (status === 'loading') return <FullScreenSpinner />;
  return <Navigate to={status === 'authenticated' ? '/home' : '/welcome'} replace />;
}
