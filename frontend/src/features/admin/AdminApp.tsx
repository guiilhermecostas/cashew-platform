import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { EmptyState, LinkButton, PageSpinner } from '../../components/ui';
import { lazy, Suspense } from 'react';
import { AdminTexts } from '../../i18n';
import { AcquirerPage } from './AcquirerPage';
import { AdminLayout } from './AdminLayout';
import { AuditPage } from './AuditPage';
import { CampaignPage } from './CampaignPage';
import { CampaignsPage } from './CampaignsPage';
import { AuthShell } from './AuthShell';
import { ChargebackDetailPage } from './ChargebackDetailPage';
import { ChargebacksPage } from './ChargebacksPage';
import { FeesPage } from './FeesPage';
import { LoginPage } from './LoginPage';
import { MerchantDetailPage } from './MerchantDetailPage';
import { MarketingLimitsPage } from './MarketingLimitsPage';
import { MerchantsPage } from './MerchantsPage';
import { NotificationsPage } from './NotificationsPage';
import { OverviewPage } from './OverviewPage';
import { PasswordPage } from './PasswordPage';
import { PaymentsPage } from './PaymentsPage';
import { PayoutAccountsPage } from './PayoutAccountsPage';
import { PayoutSettingsPage } from './PayoutSettingsPage';
import { ReserveDetailPage } from './ReserveDetailPage';
import { ReservesPage } from './ReservesPage';
import { TeamPage } from './TeamPage';
import { VerificationDetailPage } from './VerificationDetailPage';
import { VerificationsPage } from './VerificationsPage';
import { WithdrawalsPage } from './WithdrawalsPage';
import { AdminIndexRedirect, ADMIN_HOME, RequirePermission, RequireStaff, StaffGuestOnly, StartPage } from './guards';
import { AcceptInvitePage } from './AcceptInvitePage';

// Meet (ADR-0038) is its own chunk: its code is fetched when somebody opens it, not with the rest of the console.
const MeetPage = lazy(() => import('./meet/MeetPage').then((m) => ({ default: m.MeetPage })));
import { useNoIndex } from './hooks';
import { StaffSessionProvider } from './session';
import './admin.css';

const AuthScreens = () => (
  <AuthShell>
    <Outlet />
  </AuthShell>
);

const AdminNotFound = () => (
  <EmptyState
    icon={null}
    title="Page not found"
    description="There is nothing at this address in the staff console."
    action={
      <LinkButton to={ADMIN_HOME} variant="primary">
        Back to the overview
      </LinkButton>
    }
  />
);

/**
 * The whole staff console (`/admin/*`). Loaded on demand as one chunk: merchants never download it. It has its OWN session provider,
 * so nothing here reads or changes the merchant session (ADR-0014).
 */
export default function AdminApp() {
  useNoIndex();
  return (
    <AdminTexts>
      <StaffSessionProvider>
        <Routes>
          <Route index element={<AdminIndexRedirect />} />
          <Route element={<AuthScreens />}>
            <Route path="invite" element={<AcceptInvitePage />} />
            <Route element={<StaffGuestOnly />}>
              <Route path="login" element={<LoginPage />} />
            </Route>
            <Route element={<RequireStaff />}>
              <Route path="password" element={<PasswordPage />} />
            </Route>
          </Route>
          <Route element={<RequireStaff />}>
            <Route element={<AdminLayout />}>
              <Route path="overview" element={<StartPage overview={<OverviewPage />} />} />
              <Route
                path="meet"
                element={
                  <Suspense fallback={<PageSpinner />}>
                    <MeetPage />
                  </Suspense>
                }
              />
              <Route element={<RequirePermission permission="merchants:read" />}>
                <Route path="merchants" element={<MerchantsPage />} />
                <Route path="merchants/:accountId" element={<MerchantDetailPage />} />
              </Route>
              <Route element={<RequirePermission permission="payments:read" />}>
                <Route path="payments" element={<PaymentsPage />} />
              </Route>
              <Route element={<RequirePermission permission="chargebacks:read" />}>
                <Route path="chargebacks" element={<ChargebacksPage />} />
                <Route path="chargebacks/:id" element={<ChargebackDetailPage />} />
              </Route>
              <Route element={<RequirePermission permission="reserves:read" />}>
                <Route path="reserves" element={<ReservesPage />} />
                <Route path="reserves/:id" element={<ReserveDetailPage />} />
              </Route>
              <Route element={<RequirePermission permission="kyc:review" />}>
                <Route path="verifications" element={<VerificationsPage />} />
                <Route path="verifications/:accountId" element={<VerificationDetailPage />} />
              </Route>
              <Route element={<RequirePermission permission="payout_accounts:read" />}>
                <Route path="payout-accounts" element={<PayoutAccountsPage />} />
              </Route>
              <Route element={<RequirePermission permission="payouts:read" />}>
                <Route path="withdrawals" element={<WithdrawalsPage />} />
                <Route path="payout-settings" element={<PayoutSettingsPage />} />
              </Route>
              <Route element={<RequirePermission permission="fees:read" />}>
                <Route path="fees" element={<FeesPage />} />
              </Route>
              <Route element={<RequirePermission permission="acquirer:read" />}>
                <Route path="acquirer" element={<AcquirerPage />} />
              </Route>
              <Route element={<RequirePermission permission="notifications:manage" />}>
                <Route path="notifications" element={<NotificationsPage />} />
              </Route>
              <Route element={<RequirePermission permission="marketing:manage" />}>
                <Route path="marketing" element={<Navigate to="/admin/marketing/campaigns" replace />} />
                <Route path="marketing/campaigns" element={<CampaignsPage />} />
                <Route path="marketing/campaigns/new" element={<CampaignPage />} />
                <Route path="marketing/campaigns/:id" element={<CampaignPage />} />
                <Route path="marketing/limits" element={<MarketingLimitsPage />} />
              </Route>
              <Route element={<RequirePermission permission="audit:read" />}>
                <Route path="audit" element={<AuditPage />} />
              </Route>
              <Route element={<RequirePermission permission="staff:manage" />}>
                <Route path="team" element={<TeamPage />} />
              </Route>
              <Route path="*" element={<AdminNotFound />} />
            </Route>
          </Route>
          <Route path="*" element={<AdminIndexRedirect />} />
        </Routes>
      </StaffSessionProvider>
    </AdminTexts>
  );
}
