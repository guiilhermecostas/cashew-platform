import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach } from 'vitest';
import { mockApi, renderApp, session, unauthorized } from '../../test/helpers';
import { passwordFeedback } from './password';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('route guard', () => {
  it('sends signed-out visitors to /login with a safe next param', async () => {
    mockApi((url) => (url.startsWith('/api/auth/session') ? unauthorized : undefined));
    const { router } = renderApp('/payments');
    expect(await screen.findByRole('heading', { name: 'Sign in to Cash.ew' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('?next=%2Fpayments');
  });

  it('sends signed-in users away from /login to /home and renders the shell', async () => {
    mockApi((url) => (url.startsWith('/api/auth/session') ? { body: session() } : undefined));
    const { router } = renderApp('/login');
    expect(await screen.findByRole('heading', { name: 'Hello, Ada' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/home');
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  });

  it('shows the verify-email and KYC banners and disables Live until approved', async () => {
    mockApi((url) => (url.startsWith('/api/auth/session') ? { body: session({ emailVerified: false }) } : undefined));
    renderApp('/home');
    expect(await screen.findByText('Verify your email')).toBeInTheDocument();
    expect(screen.getByText('Complete identity verification to go live')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend email' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Live' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('rejects open-redirect values in ?next', async () => {
    mockApi((url) => (url.startsWith('/api/auth/session') ? { body: session() } : undefined));
    const { router } = renderApp('/login?next=//evil.com');
    await screen.findByRole('heading', { name: 'Hello, Ada' });
    expect(router.state.location.pathname).toBe('/home');
  });
});

describe('login flow', () => {
  it('signs in with email + password', async () => {
    const user = userEvent.setup();
    const api = mockApi((url, init) => {
      if (url === '/api/auth/session') return unauthorized;
      if (url === '/api/auth/login' && init.method === 'POST') return { body: { status: 'ok', session: session() } };
      return undefined;
    });
    const { router } = renderApp('/login?next=%2Fbalances');
    await user.type(await screen.findByLabelText('Email'), 'Ada@Example.com');
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/balances'));
    const login = api.calls.find((c) => c.url === '/api/auth/login')!;
    expect(login.body).toEqual({ email: 'ada@example.com', password: 'correct horse battery' });
    // the CSRF token returned by the API is kept in memory and not written to web storage
    expect(JSON.stringify({ ...localStorage })).not.toContain('csrf-token-123');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('csrf-token-123');
  });

  it('handles the MFA step, including backup codes', async () => {
    const user = userEvent.setup();
    const api = mockApi((url) => {
      if (url === '/api/auth/session') return unauthorized;
      if (url === '/api/auth/login')
        return { body: { status: 'mfa_required', challengeId: 'c'.repeat(43), expiresAt: new Date(Date.now() + 300_000).toISOString() } };
      if (url === '/api/auth/login/mfa') return { body: { status: 'ok', session: session({ mfaEnabled: true }) } };
      return undefined;
    });
    const { router } = renderApp('/login');
    await user.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    const code = await screen.findByLabelText('Authentication code');
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    await user.click(screen.getByRole('button', { name: 'Use a backup code' }));
    expect(screen.getByLabelText('Backup code')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use your authenticator app instead' }));
    await user.type(screen.getByLabelText('Authentication code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify and sign in' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    expect(api.calls.find((c) => c.url === '/api/auth/login/mfa')!.body).toEqual({ challengeId: 'c'.repeat(43), code: '123456' });
  });

  it('shows the API message for bad credentials and a countdown when locked', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    mockApi((url) => {
      if (url === '/api/auth/session') return unauthorized;
      if (url === '/api/auth/login') {
        attempts++;
        return attempts === 1
          ? { status: 401, body: { error: { code: 'invalid_credentials', message: 'Incorrect email or password.' } } }
          : {
              status: 429,
              headers: { 'retry-after': '90' },
              body: { error: { code: 'account_locked', message: 'Too many failed attempts. Try again in 2 minutes.' } },
            };
      }
      return undefined;
    });
    renderApp('/login');
    await user.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong password here');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Too many failed attempts')).toBeInTheDocument();
    expect(screen.getByText('1:30')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  });

  it('blocks submit and flags empty fields client-side', async () => {
    const user = userEvent.setup();
    const api = mockApi((url) => (url === '/api/auth/session' ? unauthorized : undefined));
    renderApp('/login');
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();
    expect(api.calls.some((c) => c.url === '/api/auth/login')).toBe(false);
  });
});

describe('password feedback', () => {
  it('rewards length, flags weak patterns', () => {
    expect(passwordFeedback('short').problem).toMatch(/at least 12/);
    expect(passwordFeedback('aaaaaaaaaaaa').problem).toBeTruthy();
    expect(passwordFeedback('abcdefghijkl').problem).toBeTruthy();
    expect(passwordFeedback('ada.lovelace.2024!', { email: 'ada.lovelace@x.com' }).problem).toMatch(/email/);
    expect(passwordFeedback('purple-giraffe-eats-pasta').level).toBe(4);
  });
});
