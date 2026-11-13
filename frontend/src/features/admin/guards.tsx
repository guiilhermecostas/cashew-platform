import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import type { StaffPermission } from '@cashew/shared';
import { EmptyState, LinkButton, PageSpinner } from '../../components/ui';
import { useStaff } from './session';

export const ADMIN_HOME = '/admin/overview';
export const ADMIN_LOGIN = '/admin/login';
export const ADMIN_PASSWORD = '/admin/password';

const Full = () => (
  <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
    <PageSpinner label="Loading the staff console…" />
  </div>
);

/** Only an in-console path is ever followed after sign-in (no open redirect). */
export const safeAdminNext = (next: string | null): string =>
  next && /^\/admin\/(?!login|password)[A-Za-z0-9/_-]*$/.test(next) ? next : ADMIN_HOME;

/** Signed-out visitors go to the staff sign-in; a temporary password must be replaced before anything else. */
export function RequireStaff({ children }: { children?: ReactNode }) {
  const { status, session } = useStaff();
  const location = useLocation();
  if (status === 'loading') return <Full />;
  if (status === 'anonymous') {
    const next = location.pathname;
    const target = next === '/admin' || next === ADMIN_HOME ? ADMIN_LOGIN : `${ADMIN_LOGIN}?next=${encodeURIComponent(next)}`;
    return <Navigate to={target} replace />;
  }
  if (session?.mustChangePassword && location.pathname !== ADMIN_PASSWORD) return <Navigate to={ADMIN_PASSWORD} replace />;
  return <>{children ?? <Outlet />}</>;
}

/** The sign-in page: a signed-in member is sent on. */
export function StaffGuestOnly({ children }: { children?: ReactNode }) {
  const { status, session } = useStaff();
  const location = useLocation();
  if (status === 'loading') return <Full />;
  if (status === 'authenticated')
    return (
      <Navigate
        to={session?.mustChangePassword ? ADMIN_PASSWORD : safeAdminNext(new URLSearchParams(location.search).get('next'))}
        replace
      />
    );
  return <>{children ?? <Outlet />}</>;
}

export function ForbiddenPage() {
  return (
    <EmptyState
      icon="lock"
      title="You do not have access to this section"
      description="Your role does not include it. If you think this is a mistake, ask an administrator."
      action={
        <LinkButton to={ADMIN_HOME} variant="primary">
          Back to the overview
        </LinkButton>
      }
    />
  );
}

/** Renders its children only when the role has the permission; otherwise a clear "no access" page (the server enforces it as well). */
export function RequirePermission({ permission, children }: { permission: StaffPermission; children?: ReactNode }) {
  const { can } = useStaff();
  if (!can(permission)) return <ForbiddenPage />;
  return <>{children ?? <Outlet />}</>;
}

/** "/admin" → the overview when signed in, the sign-in otherwise. */
export function AdminIndexRedirect() {
  const { status } = useStaff();
  if (status === 'loading') return <Full />;
  return <Navigate to={status === 'authenticated' ? ADMIN_HOME : ADMIN_LOGIN} replace />;
}
