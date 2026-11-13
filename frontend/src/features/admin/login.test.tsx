import { configure, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAdminCsrfToken } from '../../lib/api';
import { renderApp } from '../../test/helpers';
import { apiError, mockStaffApi, overview, staffSession } from '../../test/admin';

vi.setConfig({ testTimeout: 20000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

const signedOut = { 'GET /api/admin/auth/session': apiError(401, 'unauthorized', 'Please sign in.') };
const challenge = {
  body: { status: 'mfa_required', challengeId: 'c'.repeat(40), expiresAt: new Date(Date.now() + 300_000).toISOString() },
};

async function fillCredentials(email = 'sam@cash.ew', password = 'correct horse battery') {
  await userEvent.type(await screen.findByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
}

describe('staff sign-in', () => {
  it('signs in with password, then the authenticator code', async () => {
    let signedIn = false;
    const m = mockStaffApi({
      'GET /api/admin/auth/session': () => (signedIn ? { body: staffSession('reviewer') } : apiError(401, 'unauthorized', 'x')),
      'POST /api/admin/auth/login': challenge,
      'POST /api/admin/auth/mfa': () => {
        signedIn = true;
        return { body: staffSession('reviewer') };
      },
      'GET /api/admin/overview': { body: overview },
    });
    const { router } = renderApp('/admin/login');
    await fillCredentials();
    expect(await screen.findByRole('heading', { name: 'Two-step verification' })).toBeInTheDocument();
    // the password is not kept
    expect(m.calls.find((c) => c.url === '/api/admin/auth/login')?.body).toEqual({
      email: 'sam@cash.ew',
      password: 'correct horse battery',
    });

    await userEvent.type(screen.getByLabelText('Authenticator code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/overview'));
    expect(m.calls.find((c) => c.url === '/api/admin/auth/mfa')?.body).toEqual({ challengeId: 'c'.repeat(40), code: '123456' });
    expect(getAdminCsrfToken()).toBe('staff-csrf-1');
    // nothing credential-like is written to web storage
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/csrf|token|password/i);
    expect(JSON.stringify({ ...sessionStorage })).not.toMatch(/csrf|token|password/i);
  });

  it('follows a safe "next" after signing in', async () => {
    mockStaffApi({
      ...signedOut,
      'POST /api/admin/auth/login': challenge,
      'POST /api/admin/auth/mfa': { body: staffSession('admin') },
      'GET /api/admin/merchants': { body: { data: [], nextCursor: null } },
    });
    const { router } = renderApp('/admin/login?next=%2Fadmin%2Fmerchants');
    await fillCredentials();
    await userEvent.type(await screen.findByLabelText('Authenticator code'), '654321');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/merchants'));
  });

  it('shows the server message for wrong credentials, with no hint of which part was wrong', async () => {
    mockStaffApi({ ...signedOut, 'POST /api/admin/auth/login': apiError(401, 'invalid_credentials', 'Incorrect email or password.') });
    renderApp('/admin/login');
    await fillCredentials();
    expect(await screen.findByText('Incorrect email or password.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Authenticator code')).not.toBeInTheDocument();
  });

  it('validates the form before calling the API', async () => {
    const m = mockStaffApi(signedOut);
    renderApp('/admin/login');
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.includes('/auth/login'))).toBe(false);
  });

  it('shows a countdown while locked out', async () => {
    mockStaffApi({
      ...signedOut,
      'POST /api/admin/auth/login': {
        status: 429,
        body: { error: { code: 'account_locked', message: 'Too many failed attempts.' } },
        headers: { 'retry-after': '90' },
      },
    });
    renderApp('/admin/login');
    await fillCredentials();
    expect(await screen.findByText('Too many attempts')).toBeInTheDocument();
    expect(screen.getByText('1:30')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('handles a wrong authenticator code and an expired sign-in attempt', async () => {
    let n = 0;
    mockStaffApi({
      ...signedOut,
      'POST /api/admin/auth/login': challenge,
      'POST /api/admin/auth/mfa': () =>
        n++ === 0
          ? apiError(401, 'mfa_invalid', 'That code is not valid. Try again.')
          : apiError(401, 'token_invalid', 'This sign-in attempt expired. Please start again.'),
    });
    renderApp('/admin/login');
    await fillCredentials();
    const code = await screen.findByLabelText('Authenticator code');
    await userEvent.type(code, '111111');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByText('That code is not valid. Try again.')).toBeInTheDocument();
    expect(screen.getByLabelText('Authenticator code')).toHaveValue('');

    await userEvent.type(screen.getByLabelText('Authenticator code'), '222222');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByText('This sign-in attempt expired. Please start again.')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
  });

  it('rejects a code that is not six digits without calling the API', async () => {
    const m = mockStaffApi({ ...signedOut, 'POST /api/admin/auth/login': challenge });
    renderApp('/admin/login');
    await fillCredentials();
    await userEvent.type(await screen.findByLabelText('Authenticator code'), '12');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByText('Enter the 6-digit code.')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.includes('/auth/mfa'))).toBe(false);
  });
});

describe('forced password change', () => {
  const must = { 'GET /api/admin/auth/session': { body: staffSession('reviewer', { mustChangePassword: true }) } };

  it('replaces a temporary password, then opens the console', async () => {
    let changed = false;
    const m = mockStaffApi({
      'GET /api/admin/auth/session': () => ({ body: staffSession('reviewer', { mustChangePassword: !changed }) }),
      'POST /api/admin/auth/password': () => {
        changed = true;
        return { body: { ok: true } };
      },
      'GET /api/admin/overview': { body: overview },
    });
    const { router } = renderApp('/admin/overview');
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Current password'), 'temporary-password-1');
    await userEvent.type(screen.getByLabelText('New password'), 'a much better passphrase 42');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a much better passphrase 42');
    await userEvent.type(screen.getByLabelText('Authenticator code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/overview'));
    expect(m.calls.find((c) => c.url === '/api/admin/auth/password')?.body).toEqual({
      currentPassword: 'temporary-password-1',
      newPassword: 'a much better passphrase 42',
      code: '123456',
    });
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
  });

  it('checks the new password locally and shows server problems', async () => {
    const m = mockStaffApi({
      ...must,
      'POST /api/admin/auth/password': apiError(401, 'mfa_invalid', 'That code is not valid. Try again.'),
    });
    renderApp('/admin/password');
    await screen.findByRole('heading', { name: 'Choose a new password' });
    await userEvent.type(screen.getByLabelText('Current password'), 'temporary-password-1');
    await userEvent.type(screen.getByLabelText('New password'), 'short');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'different');
    await userEvent.type(screen.getByLabelText('Authenticator code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByText('The two passwords do not match')).toBeInTheDocument();
    expect(screen.getByText('Use at least 12 characters', { selector: '.field-error *, .field-error' })).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.includes('/auth/password'))).toBe(false);

    await userEvent.clear(screen.getByLabelText('New password'));
    await userEvent.clear(screen.getByLabelText('Confirm new password'));
    await userEvent.type(screen.getByLabelText('New password'), 'a much better passphrase 42');
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'a much better passphrase 42');
    await userEvent.click(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByText('That code is not valid. Try again.')).toBeInTheDocument();
    expect(screen.getByLabelText('Authenticator code')).toHaveValue('');
  });
});
