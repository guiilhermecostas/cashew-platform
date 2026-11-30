import { configure, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session, unauthorized } from '../test/helpers';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

afterEach(() => {
  window.history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
});

const guest = () => mockApi((url) => (url.startsWith('/api/auth/session') ? unauthorized : undefined));
const signedIn = () => mockApi((url) => (url.startsWith('/api/auth/session') ? { body: session() } : undefined));

describe('the front door', () => {
  it('"/" sends a guest to the landing page, replacing the entry (Back does not come back to a redirect)', async () => {
    const api = guest();
    const { router } = renderApp('/');
    expect(await screen.findByRole('heading', { level: 1, name: /Accept Pix, cards and MB.WAY with one integration/ })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/welcome');
    expect(router.state.historyAction).toBe('REPLACE');
    expect(router.state.location.search).toBe('');
    expect(api.calls.map((c) => c.url)).toEqual(['/api/auth/session']); // the bare address reads the session, once, to choose
  });

  it('"/" sends a signed-in person to the dashboard, as before', async () => {
    signedIn();
    const { router } = renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Hello, Ada' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/home');
  });

  it('"/index.html" ends up on the same front door', async () => {
    guest();
    const { router } = renderApp('/index.html');
    await screen.findByRole('heading', { level: 1, name: /Accept Pix, cards and MB.WAY with one integration/ });
    expect(router.state.location.pathname).toBe('/welcome');
  });

  it('a protected deep link still goes to /login with its ?next=', async () => {
    guest();
    const { router } = renderApp('/payments');
    expect(await screen.findByRole('heading', { name: 'Sign in to Cash.ew' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('?next=%2Fpayments');
  });

  it.each(['/login', '/signup', '/forgot-password'])('%s is still the sign-in side of the app, not the landing page', async (path) => {
    guest();
    const { router } = renderApp(path);
    await waitFor(() => expect(screen.getByRole('main')).toBeInTheDocument());
    expect(router.state.location.pathname).toBe(path);
    expect(screen.queryByRole('heading', { level: 1, name: /Accept Pix, cards and MB.WAY with one integration/ })).not.toBeInTheDocument();
  });

  it('a signed-in person who opens /welcome just sees it, with no API call', async () => {
    window.history.replaceState({}, '', '/welcome');
    const api = signedIn();
    const { router } = renderApp('/welcome');
    expect(await screen.findByRole('heading', { level: 1, name: /Accept Pix, cards and MB.WAY with one integration/ })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/welcome');
    expect(api.calls).toEqual([]);
  });
});
