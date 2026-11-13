import { lazy, Suspense } from 'react';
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
import { BalancesPage } from '../features/balances/BalancesPage';
import { DevelopersPage } from '../features/developers/DevelopersPage';
import { HomePage } from '../features/home/HomePage';
import { OnboardingPage } from '../features/onboarding/OnboardingPage';
import { PaymentsPage } from '../features/payments/PaymentsPage';
import { GuestOnly, IndexRedirect, RequireAuth } from './guards';
import { NotFoundPage } from './NotFoundPage';
import { PageSpinner } from '../components/ui';

// The phone-number metadata (libphonenumber) is large, so the pages that need it load on demand.
const SignupPage = lazy(() => import('../features/auth/SignupPage').then((m) => ({ default: m.SignupPage })));
const SettingsPage = lazy(() => import('../features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));
// KPI dashboard: charts only this page needs, loaded on demand.
const KpiPage = lazy(() => import('../features/kpi/KpiPage').then((m) => ({ default: m.KpiPage })));
// Hosted checkout: public, loaded on demand (Stripe.js itself is fetched from js.stripe.com only when a payable session is shown).
const CheckoutPage = lazy(() => import('../features/checkout/CheckoutPage'));
const CompletePage = lazy(() => import('../features/checkout/CompletePage'));
// Legal pages: public, signed in or out, loaded on demand.
const TermsPage = lazy(() => import('../features/legal/TermsPage'));
const PrivacyPage = lazy(() => import('../features/legal/PrivacyPage'));
// Staff console (/admin/*): its own chunk, its own session; merchants never download it (ADR-0014).
const AdminApp = lazy(() => import('../features/admin/AdminApp'));
const lazyPage = (node: JSX.Element) => <Suspense fallback={<PageSpinner />}>{node}</Suspense>;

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
    ],
  },
  {
    // Customer-facing hosted checkout: public, outside the authenticated app and the auth split-screen.
    element: <CheckoutLayout />,
    errorElement: <RouteError />,
    children: [
      { path: '/pay/:id', element: lazyPage(<CheckoutPage />) },
      { path: '/pay/:id/complete', element: lazyPage(<CompletePage />) },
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
  { path: '/admin/*', element: lazyPage(<AdminApp />), errorElement: <RouteError /> },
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
              { path: '/payments', element: <PaymentsPage /> },
              { path: '/balances', element: <BalancesPage /> },
              { path: '/kpi', element: lazyPage(<KpiPage />) },
              { path: '/developers', element: <DevelopersPage /> },
              { path: '/settings', element: lazyPage(<SettingsPage />) },
              { path: '/onboarding', element: <OnboardingPage /> },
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
