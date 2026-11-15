import { configure, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, unauthorized } from '../../test/helpers';
import { tokenFromLocation } from './urlToken';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

const TOKEN = 'tok_0123456789abcdefghijklmnopqrstuvwxyz';

describe('tokenFromLocation (links in e-mails carry the token in the URL fragment)', () => {
  it('reads the fragment, and still reads the older ?token= form', () => {
    expect(tokenFromLocation(`#token=${TOKEN}`, new URLSearchParams())).toBe(TOKEN);
    expect(tokenFromLocation('', new URLSearchParams(`token=${TOKEN}`))).toBe(TOKEN);
  });
  it('prefers the fragment, decodes it, and ignores other fragment parameters', () => {
    expect(tokenFromLocation('#token=a%2Bb%3D', new URLSearchParams('token=old'))).toBe('a+b=');
    expect(tokenFromLocation('#section=x&token=abc', new URLSearchParams())).toBe('abc');
  });
  it('is null when there is no token at all', () => {
    expect(tokenFromLocation('', new URLSearchParams())).toBeNull();
    expect(tokenFromLocation('#nothing', new URLSearchParams('x=1'))).toBeNull();
    expect(tokenFromLocation('#token=', new URLSearchParams())).toBeNull();
  });
});

describe('reset-password link', () => {
  const api = (calls: { current: unknown[] }) =>
    mockApi((url, init) => {
      if (url === '/api/auth/session') return unauthorized;
      if (url === '/api/auth/reset-password') {
        calls.current.push(JSON.parse(String(init.body)));
        return { body: { ok: true } };
      }
      return undefined;
    });

  it.each([
    ['the fragment', `/reset-password#token=${TOKEN}`],
    ['the older query string', `/reset-password?token=${TOKEN}`],
  ])('uses the token from %s, removes it from the address bar and sends it once', async (_n, path) => {
    const seen = { current: [] as unknown[] };
    api(seen);
    const { router } = renderApp(path);
    const field = await screen.findByLabelText('New password');
    await waitFor(() => {
      expect(router.state.location.hash).toBe('');
      expect(router.state.location.search).toBe('');
      expect(router.state.location.pathname).toBe('/reset-password');
    });
    await userEvent.type(field, 'correct horse battery staple 42');
    await userEvent.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText('Password updated')).toBeInTheDocument();
    expect(seen.current).toEqual([{ token: TOKEN, password: 'correct horse battery staple 42' }]);
  });

  it('a page opened without a token says the link is not valid', async () => {
    api({ current: [] });
    renderApp('/reset-password');
    expect(await screen.findByText('This reset link is not valid')).toBeInTheDocument();
  });
});

describe('verify-email link', () => {
  it.each([
    ['the fragment', `/verify-email#token=${TOKEN}`],
    ['the older query string', `/verify-email?token=${TOKEN}`],
  ])('posts the token from %s exactly once and strips it from the URL', async (_n, path) => {
    const bodies: unknown[] = [];
    mockApi((url, init) => {
      if (url === '/api/auth/session') return unauthorized;
      if (url === '/api/auth/verify-email') {
        bodies.push(JSON.parse(String(init.body)));
        return { body: { ok: true } };
      }
      return undefined;
    });
    const { router } = renderApp(path);
    expect(await screen.findByText('Email verified')).toBeInTheDocument();
    expect(bodies).toEqual([{ token: TOKEN }]);
    expect(router.state.location.hash).toBe('');
    expect(router.state.location.search).toBe('');
  });
});
