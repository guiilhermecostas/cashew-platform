import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import type { StaffPermission } from '@cashew/shared';
import { t } from '../../i18n';
import { EmptyState, LinkButton, PageSpinner } from '../../components/ui';
import { useStaff } from './session';

export const ADMIN_HOME = '/admin/overview';
export const ADMIN_LOGIN = '/admin/login';
export const ADMIN_PASSWORD = '/admin/password';

const Full = () => (
  <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
    <PageSpinner label={t('Loading the staff console…')} />
  </div>
);

/** Only an in-console path is ever followed after sign-in (no open redirect). */
export const safeAdminNext = (next: string | null): string =>
  // The only `#` that is followed is a meeting code (letters, digits and dashes): Meet's links keep the code there (ADR-0038).
  next && /^\/admin\/(?!login|password)[A-Za-z0-9/_-]*(#[a-z0-9-]{0,40})?$/.test(next) ? next : ADMIN_HOME;

/** Signed-out visitors go to the staff sign-in; a temporary password must be replaced before anything else. */
export function RequireStaff({ children }: { children?: ReactNode }) {
  const { status, session } = useStaff();
  const location = useLocation();
  if (status === 'loading') return <Full />;
  if (status === 'anonymous') {
    const next = location.pathname + (location.pathname === '/admin/meet' ? location.hash : '');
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

/** Where a member lands: the first section their access includes, in the order of the menu. The overview needs the merchants permission. */
const LANDING: Array<[string, StaffPermission]> = [
  ['/admin/overview', 'merchants:read'],
  ['/admin/merchants', 'merchants:read'],
  ['/admin/payments', 'payments:read'],
  ['/admin/verifications', 'kyc:review'],
  ['/admin/withdrawals', 'payouts:read'],
  ['/admin/payout-accounts', 'payout_accounts:read'],
  ['/admin/notifications', 'notifications:manage'],
  ['/admin/marketing', 'marketing:manage'],
  ['/admin/fees', 'fees:read'],
  ['/admin/acquirer', 'acquirer:read'],
  ['/admin/audit', 'audit:read'],
  ['/admin/team', 'staff:manage'],
];
export const firstAllowedPath = (can: (p: StaffPermission) => boolean): string | null => LANDING.find(([, p]) => can(p))?.[0] ?? null;

export function ForbiddenPage() {
  return (
    <EmptyState
      icon="lock"
      title={t('You do not have access to this section')}
      description={t('Your access does not include it. If you think this is a mistake, ask an administrator.')}
      action={<BackHomeButton />}
    />
  );
}

/** "Back to the start" goes to the first section the member can open (never to a page that would refuse them). */
function BackHomeButton() {
  const { can } = useStaff();
  const home = firstAllowedPath(can);
  return home ? (
    <LinkButton to={home} variant="primary">
      {t(home === ADMIN_HOME ? 'Go to the overview' : 'Go to your start page')}
    </LinkButton>
  ) : null;
}

/** A member whose access includes no section yet (the invitation or the change is still being set up). */
export function NoAccessYet() {
  return (
    <EmptyState
      icon="lock"
      title={t('Your account has no access yet')}
      description={t('You are signed in, but no section is enabled for you. Ask an administrator to give you access.')}
    />
  );
}

/** The start page: the overview for those who may read it, otherwise the first section they can use. */
export function StartPage({ overview }: { overview: ReactNode }) {
  const { can } = useStaff();
  if (can('merchants:read')) return <>{overview}</>;
  const home = firstAllowedPath(can);
  return home ? <Navigate to={home} replace /> : <NoAccessYet />;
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
