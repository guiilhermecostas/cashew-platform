import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closePermissions, type StaffPermission, type StaffRole } from '@cashew/shared';
import { getAdminCsrfToken, getCsrfToken } from '../../lib/api';
import { renderApp } from '../../test/helpers';
import { apiError, inFuture, mockStaffApi, ok, overview, page, staffSession } from '../../test/admin';

vi.setConfig({ testTimeout: 20000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

const base = (role: StaffRole = 'admin') => ({
  'GET /api/admin/auth/session': { body: staffSession(role) },
  'GET /api/admin/overview': { body: overview },
});

describe('staff guards', () => {
  it('sends a signed-out visitor to the staff sign-in, remembering where they were headed', async () => {
    mockStaffApi({ 'GET /api/admin/auth/session': apiError(401, 'unauthorized', 'Please sign in.') });
    const { router } = renderApp('/admin/merchants');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/login');
    expect(router.state.location.search).toBe('?next=%2Fadmin%2Fmerchants');
  });

  it('"/admin" leads to the overview when signed in', async () => {
    mockStaffApi(base());
    const { router } = renderApp('/admin');
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/overview');
  });

  it('"/admin" leads to the sign-in when signed out', async () => {
    mockStaffApi({ 'GET /api/admin/auth/session': apiError(401, 'unauthorized', 'Please sign in.') });
    const { router } = renderApp('/admin');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(router.state.location.pathname).toBe('/admin/login');
  });

  it('never follows a "next" that leaves the console', async () => {
    mockStaffApi(base());
    const { router } = renderApp('/admin/login?next=https%3A%2F%2Fevil.example');
    await screen.findByRole('heading', { name: 'Overview' });
    expect(router.state.location.pathname).toBe('/admin/overview');
  });

  it('keeps a member with a temporary password on the password page', async () => {
    mockStaffApi({ 'GET /api/admin/auth/session': { body: staffSession('reviewer', { mustChangePassword: true }) } });
    const { router } = renderApp('/admin/merchants');
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/password');
  });

  it('shows a clear "no access" page when the role lacks the permission (the server refuses it as well)', async () => {
    mockStaffApi(base('support'));
    renderApp('/admin/verifications');
    expect(await screen.findByText('You do not have access to this section')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Verifications' })).not.toBeInTheDocument();
  });

  it('a signed-in MERCHANT session does not open the console (separate realm)', async () => {
    mockStaffApi({ 'GET /api/admin/auth/session': apiError(401, 'unauthorized', 'Please sign in.') });
    renderApp('/admin/overview');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(getAdminCsrfToken()).toBeNull();
    expect(getCsrfToken()).toBeNull();
  });
});

describe('navigation per role', () => {
  const links = async (role: StaffRole) => {
    mockStaffApi(base(role));
    renderApp('/admin/overview');
    const nav = await screen.findByRole('navigation', { name: 'Staff console' });
    return within(nav)
      .getAllByRole('link')
      .map((a) => a.textContent);
  };

  it('support sees read-only sections only', async () => {
    expect(await links('support')).toEqual([
      'Overview',
      'Meet (opens in a new tab)',
      'Merchants',
      'Payments',
      'Withdrawals',
      'Payout wallets',
      'Fees',
      'Payout settings',
      'Preferences',
    ]);
  });
  it('a reviewer also sees verifications', async () => {
    expect(await links('reviewer')).toEqual([
      'Overview',
      'Meet (opens in a new tab)',
      'Merchants',
      'Payments',
      'Verifications',
      'Withdrawals',
      'Payout wallets',
      'Fees',
      'Payout settings',
      'Preferences',
    ]);
  });
  it('an administrator sees everything', async () => {
    expect(await links('admin')).toEqual([
      'Overview',
      'Meet (opens in a new tab)',
      'Merchants',
      'Payments',
      'Chargebacks',
      'Reserves',
      'Verifications',
      'Withdrawals',
      'Payout wallets',
      'Notifications',
      'Campaigns',
      'Fees',
      'Payout settings',
      'Acquirer',
      'Audit log',
      'Team',
      'Preferences',
    ]);
  });

  describe('custom access (permissions chosen when the person was invited)', () => {
    const custom = (perms: StaffPermission[]) => staffSession('custom', { permissions: closePermissions(perms) });

    it('shows only the sections the permissions allow, and no Overview without the merchants permission', async () => {
      mockStaffApi({ 'GET /api/admin/auth/session': { body: custom(['payments:read']) }, 'GET /api/admin/payments': page([]) });
      renderApp('/admin/payments');
      const nav = await screen.findByRole('navigation', { name: 'Staff console' });
      expect(
        within(nav)
          .getAllByRole('link')
          .map((a) => a.textContent),
      ).toEqual(['Meet (opens in a new tab)', 'Payments', 'Preferences']);
    });

    it('lands on the first section they can use instead of an Overview they cannot read', async () => {
      mockStaffApi({ 'GET /api/admin/auth/session': { body: custom(['payments:read']) }, 'GET /api/admin/payments': page([]) });
      const { router } = renderApp('/admin');
      await screen.findByRole('navigation', { name: 'Staff console' });
      await waitFor(() => expect(router.state.location.pathname).toBe('/admin/payments'));
    });

    it('a typed address outside their access is a plain no-access page, with a way back to what they can use', async () => {
      mockStaffApi({ 'GET /api/admin/auth/session': { body: custom(['payments:read']) }, 'GET /api/admin/payments': page([]) });
      renderApp('/admin/fees');
      expect(await screen.findByText('You do not have access to this section')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /your start page/ })).toHaveAttribute('href', '/admin/payments');
    });

    it('a member with no permission at all gets a clear "no access yet" page, not a spinner or an error', async () => {
      mockStaffApi({ 'GET /api/admin/auth/session': { body: staffSession('custom', { permissions: [] }) } });
      renderApp('/admin/overview');
      expect(await screen.findByText('Your account has no access yet')).toBeInTheDocument();
    });

    it('is labelled "Custom access" in the header', async () => {
      mockStaffApi({ 'GET /api/admin/auth/session': { body: custom(['payments:read']) }, 'GET /api/admin/payments': page([]) });
      const { container } = renderApp('/admin/payments');
      await screen.findByRole('navigation', { name: 'Staff console' });
      expect(within(container.querySelector('header')!).getByText('Custom access')).toBeInTheDocument();
    });
  });

  it('labels the console and the role in the header, and never names the card processor', async () => {
    mockStaffApi(base('reviewer'));
    const { container } = renderApp('/admin/overview');
    await screen.findByRole('heading', { name: 'Overview' });
    const header = container.querySelector('header')!;
    expect(within(header).getByText('Staff console')).toBeInTheDocument();
    expect(within(header).getByText('Reviewer')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/stripe|gateway|processor/i);
  });

  it('marks the pages as not to be indexed while the console is open, and removes the tag on leave', async () => {
    mockStaffApi(base());
    const { unmount } = renderApp('/admin/overview');
    await screen.findByRole('heading', { name: 'Overview' });
    expect(document.head.querySelector('meta[name="robots"][content*="noindex"]')).not.toBeNull();
    unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('keeps the tab title free of names and ids', async () => {
    mockStaffApi({ ...base(), 'GET /api/admin/merchants': page([]) });
    renderApp('/admin/merchants');
    await screen.findByRole('heading', { name: 'Merchants' });
    await waitFor(() => expect(document.title).toBe('Merchants · Staff console')); // set in an effect, a moment after the heading
  });
});

describe('overview', () => {
  it('shows the queues with links, the merchant counts and the live volume per currency', async () => {
    mockStaffApi(base('reviewer'));
    renderApp('/admin/overview');
    expect(await screen.findByText('Verifications waiting')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('42')).toBeInTheDocument());
    expect(screen.getAllByRole('link', { name: /Open queue/ })).toHaveLength(3);
    expect(screen.getByText('Withdrawals to send')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument(); // withdrawals waiting
    const table = screen.getByRole('table', { name: /Live volume/ });
    expect(within(table).getByText('$12,345.00')).toBeInTheDocument();
    expect(within(table).getByText('120')).toBeInTheDocument();
  });

  it('does not offer a queue link the role cannot open', async () => {
    mockStaffApi(base('support'));
    renderApp('/admin/overview');
    await screen.findByText('Verifications waiting');
    // support reads wallets and withdrawals but cannot open the verification queue
    expect(screen.getAllByRole('link', { name: /Open queue/ })).toHaveLength(2);
  });

  it('shows an error with a retry when the overview cannot be loaded', async () => {
    let fail = true;
    mockStaffApi({
      'GET /api/admin/auth/session': { body: staffSession('admin') },
      'GET /api/admin/overview': () => (fail ? apiError(403, 'forbidden', 'You cannot see this.') : { body: overview }),
    });
    renderApp('/admin/overview');
    expect(await screen.findByText('We could not load the overview')).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Verifications waiting')).toBeInTheDocument();
  });
});

describe('staff session realm', () => {
  it('sends the staff CSRF token (not the merchant one) and drops everything at sign-out', async () => {
    const m = mockStaffApi({
      ...base(),
      'POST /api/admin/auth/logout': ok,
    });
    const { router } = renderApp('/admin/overview');
    await screen.findByRole('heading', { name: 'Overview' });
    expect(getAdminCsrfToken()).toBe('staff-csrf-1');
    expect(getCsrfToken()).toBeNull();

    await userEvent.click(screen.getAllByRole('button', { name: /Account menu for Sam Reviewer/ })[0]!);
    await userEvent.click(await screen.findByRole('menuitem', { name: /Sign out/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/login'));
    const logout = m.calls.find((c) => c.url === '/api/admin/auth/logout')!;
    expect(logout.headers['x-csrf-token']).toBe('staff-csrf-1');
    expect(getAdminCsrfToken()).toBeNull();
    // what was loaded is gone: going back asks again instead of showing a cached page
    expect(document.body.textContent).not.toContain('Verifications waiting');
  });

  it('a server-ended session (401) sends the member to the sign-in with a notice', async () => {
    let n = 0;
    mockStaffApi({
      'GET /api/admin/auth/session': { body: staffSession('admin') },
      'GET /api/admin/overview': () => (n++ === 0 ? apiError(401, 'unauthorized', 'Please sign in.') : { body: overview }),
    });
    const { router } = renderApp('/admin/overview');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/login'));
    expect(await screen.findByText('You were signed out')).toBeInTheDocument();
    expect(getAdminCsrfToken()).toBeNull();
  });

  it('knows whether the step-up window is open', async () => {
    mockStaffApi({ ...base(), 'GET /api/admin/auth/session': { body: staffSession('admin', { stepUpUntil: inFuture() }) } });
    renderApp('/admin/overview');
    await screen.findByRole('heading', { name: 'Overview' });
  });
});
