import { lazy, type ComponentType } from 'react';
import { RouteError } from './RouteError';
import { createBrowserRouter, createMemoryRouter, Navigate, type RouteObject } from 'react-router-dom';
import { AppLayout } from '../layouts/AppLayout';
import { AuthLayout } from '../layouts/AuthLayout';
import { CheckoutLayout } from '../layouts/CheckoutLayout';
import { LegalLayout } from '../layouts/LegalLayout';
import { DevMailboxPage } from '../features/auth/DevMailboxPage';
import { ForgotPasswordPage } from '../features/auth/ForgotPasswordPage';
import { LoginPage } from '../features/auth/LoginPage';
import { ResetPasswordPage } from '../features/auth/ResetPasswordPage';
import { VerifyEmailPage } from '../features/auth/VerifyEmailPage';
import { UnsubscribePage } from '../features/marketing/UnsubscribePage';
import { RequirePermission } from '../components/NoAccess';
import { HomePage } from '../features/home/HomePage';
import { KpiIndexRedirect } from '../features/kpi/KpiTabs';
import { GuestOnly, IndexRedirect, RequireAuth } from './guards';
import { NotFoundPage } from './NotFoundPage';
import { BalancesPage, ChargebacksPage, DevelopersPage, KpiPage, OnboardingPage, PaymentsPage, SettingsPage, lazyPage } from './lazyRoutes';
import { msg } from '../i18n';

// Pages load on demand (app/lazyRoutes.tsx: payments, balances, developers, onboarding, settings, KPI). The phone-number metadata (libphonenumber)
// is large, so the pages that need it load on demand too.
// A page the person's role does not include shows the plain "no access" page instead of a stream of refused requests. The server enforces the same
// rules on every request (backend/src/plugins/team-access.ts); this only shapes what is shown.
const gated = (need: Parameters<typeof RequirePermission>[0]['need'], node: JSX.Element, what?: string) => (
  <RequirePermission need={need} {...(what ? { what } : {})}>
    {node}
  </RequirePermission>
);
const SignupPage = lazy(() => import('../features/auth/SignupPage').then((m) => ({ default: m.SignupPage })));
// Each KPI sub-tab is its own chunk: the page shell is light, a tab loads when it is opened.
const kpiTab = (load: () => Promise<{ default: ComponentType }>) => {
  const Tab = lazy(load);
  return lazyPage(<Tab />);
};
// Hosted checkout: public, loaded on demand (Stripe.js itself is fetched from js.stripe.com only when a payable session is shown).
const CheckoutPage = lazy(() => import('../features/checkout/CheckoutPage'));
const CompletePage = lazy(() => import('../features/checkout/CompletePage'));
// Face verification capture page (the link of an e-mail, /face#<token>): public, no session, loaded on demand (ADR-0031).
const FacePage = lazy(() => import('../features/face/FacePage'));
// Public documentation (/docs): no session, no API call; its own small shell and its panels load on demand.
const PublicDocsLayout = lazy(() => import('../layouts/PublicDocsLayout'));
const PublicDocsPage = lazy(() => import('../features/developers/PublicDocsPage'));
// The landing page (/welcome, and / for people who are not signed in): public, no session, no API call, loaded on demand (its WebGL background is not in the entry).
const WelcomePage = lazy(() => import('../features/landing/WelcomePage'));
// Legal pages: public, signed in or out, loaded on demand.
const TermsPage = lazy(() => import('../features/legal/TermsPage'));
const PrivacyPage = lazy(() => import('../features/legal/PrivacyPage'));
// Staff console (/admin/*): its own chunk, its own session; merchants never download it (ADR-0014).
const TeamInvitePage = lazy(() => import('../features/team/AcceptInvitePage'));
const AdminApp = lazy(() => import('../features/admin/AdminApp'));
// Meet (/meet, ADR-0038, ADR-0039): video meetings for members of the console and for invited platform users. Its own page, opened in its own tab; its own chunk.
const MeetApp = lazy(() => import('../features/meet/MeetApp'));

/**
 * Route table. Feature owners: replace the page component for your path (keep the path), or add nested children
 * (e.g. { path: 'payments/:id', element: <PaymentDetailPage/> }) inside the authenticated group.
 */
export const routes: RouteObject[] = [
  { path: '/', element: <IndexRedirect /> },
  {
    element: <AuthLayout />,
    errorElement: <RouteError />,
    children: [
      {
        element: <GuestOnly />,
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/signup', element: lazyPage(<SignupPage />) },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
        ],
      },
      // Token pages work signed in or out.
      { path: '/verify-email', element: <VerifyEmailPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '/unsubscribe', element: <UnsubscribePage /> },
      // The link of an invitation to a team: works signed in or out (the person is usually new).
      { path: '/invite', element: lazyPage(<TeamInvitePage />) },
    ],
  },
  {
    // Customer-facing hosted checkout (and the e-mail capture page that shares its minimal shell): public, outside the authenticated app and the auth split-screen.
    element: <CheckoutLayout />,
    errorElement: <RouteError />,
    children: [
      { path: '/pay/:id', element: lazyPage(<CheckoutPage />) },
      { path: '/pay/:id/complete', element: lazyPage(<CompletePage />) },
      // Opened from an e-mail, on a phone or a computer: the token travels in the address fragment; the page works without a session.
      { path: '/face', element: lazyPage(<FacePage />) },
    ],
  },
  {
    // Terms of Service + Privacy Policy: public, outside the auth split-screen and the authenticated app.
    element: <LegalLayout />,
    errorElement: <RouteError />,
    children: [
      { path: '/terms', element: lazyPage(<TermsPage />) },
      { path: '/privacy', element: lazyPage(<PrivacyPage />) },
    ],
  },
  {
    // The documentation for everyone: the Documentation and Example project tabs without an account (the same panels as the dashboard's Developers page).
    element: lazyPage(<PublicDocsLayout />),
    errorElement: <RouteError />,
    children: [{ path: '/docs', element: lazyPage(<PublicDocsPage />) }],
  },
  { path: '/welcome', element: lazyPage(<WelcomePage />), errorElement: <RouteError /> },
  { path: '/admin/*', element: lazyPage(<AdminApp />), errorElement: <RouteError /> },
  { path: '/meet', element: lazyPage(<MeetApp />), errorElement: <RouteError /> },
  ...(import.meta.env.DEV ? [{ path: '/dev/mailbox', element: <DevMailboxPage /> } satisfies RouteObject] : []),
  {
    element: <RequireAuth />,
    errorElement: <RouteError />,
    children: [
      {
        element: <AppLayout />,
        children: [
          {
            // Pathless wrapper: a page that fails shows the error INSIDE the app shell (sidebar and header stay usable).
            errorElement: <RouteError />,
            children: [
              { path: '/home', element: <HomePage /> },
              { path: '/payments', element: gated('payments:read', lazyPage(<PaymentsPage />), msg('payments')) },
              { path: '/chargebacks', element: gated('chargebacks:read', lazyPage(<ChargebacksPage />), msg('chargebacks')) },
              { path: '/balances', element: gated('balances:read', lazyPage(<BalancesPage />), msg('balances')) },
              {
                path: '/kpi',
                element: gated('reports:read', lazyPage(<KpiPage />), msg('reports')),
                children: [
                  { index: true, element: <KpiIndexRedirect /> },
                  {
                    path: 'overview',
                    element: kpiTab(() => import('../features/kpi/OverviewTab').then((m) => ({ default: m.OverviewTab }))),
                  },
                  {
                    path: 'sales',
                    element: kpiTab(() => import('../features/kpi/reports/SalesTab').then((m) => ({ default: m.SalesTab }))),
                  },
                  {
                    path: 'payments',
                    element: kpiTab(() => import('../features/kpi/reports/PaymentsTab').then((m) => ({ default: m.PaymentsTab }))),
                  },
                  {
                    path: 'refunds',
                    element: kpiTab(() => import('../features/kpi/reports/RefundsTab').then((m) => ({ default: m.RefundsTab }))),
                  },
                  {
                    path: 'customers',
                    element: kpiTab(() => import('../features/kpi/reports/CustomersTab').then((m) => ({ default: m.CustomersTab }))),
                  },
                  {
                    path: 'payouts',
                    element: kpiTab(() => import('../features/kpi/reports/PayoutsTab').then((m) => ({ default: m.PayoutsTab }))),
                  },
                  { path: 'fees', element: kpiTab(() => import('../features/kpi/reports/FeesTab').then((m) => ({ default: m.FeesTab }))) },
                  {
                    path: 'compare',
                    element: kpiTab(() => import('../features/kpi/reports/CompareTab').then((m) => ({ default: m.CompareTab }))),
                  },
                  { path: '*', element: <KpiIndexRedirect /> },
                ],
              },
              {
                path: '/developers',
                element: gated(['api_keys:manage', 'webhooks:read'], lazyPage(<DevelopersPage />), msg('the developer tools')),
              },
              { path: '/settings', element: lazyPage(<SettingsPage />) },
              { path: '/onboarding', element: gated('verification:manage', lazyPage(<OnboardingPage />), msg('identity verification')) },
            ],
          },
        ],
      },
    ],
  },
  { path: '/index.html', element: <Navigate to="/" replace /> },
  { path: '*', element: <NotFoundPage /> },
];

export const createRouter = () => createBrowserRouter(routes);
export const createTestRouter = (initialEntries: string[]) => createMemoryRouter(routes, { initialEntries });
