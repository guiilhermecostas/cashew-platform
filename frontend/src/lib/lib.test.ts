import { afterEach } from 'vitest';
import { api, ApiError, setCsrfToken, setUnauthorizedHandler } from './api';
import { safeNext } from './nav';
import { applyTheme, getThemePref, setThemePref } from './theme';
import { mockApi } from '../test/helpers';

afterEach(() => {
  vi.unstubAllGlobals();
  setCsrfToken(null);
  setUnauthorizedHandler(null);
});

describe('safeNext', () => {
  it('only allows in-app relative paths', () => {
    expect(safeNext('/payments?x=1')).toBe('/payments?x=1');
    for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', '', null, undefined, '/login'])
      expect(safeNext(bad as string)).toBe('/home');
  });
});

describe('api()', () => {
  it('sends the CSRF header on writes only, with same-origin credentials', async () => {
    const m = mockApi(() => ({ body: { ok: true } }));
    setCsrfToken('tok');
    await api('/api/x');
    await api('/api/x', { method: 'POST', body: { a: 1 } });
    expect(m.calls[0]!.headers['x-csrf-token']).toBeUndefined();
    expect(m.calls[1]!.headers['x-csrf-token']).toBe('tok');
    expect((m.fn.mock.calls[1]![1] as RequestInit).credentials).toBe('same-origin');
  });

  it('turns error envelopes into ApiError and triggers the 401 handler', async () => {
    mockApi(() => ({ status: 401, body: { error: { code: 'unauthorized', message: 'Please sign in.' } } }));
    const h = vi.fn();
    setUnauthorizedHandler(h);
    await expect(api('/api/x')).rejects.toMatchObject({ code: 'unauthorized', status: 401 });
    expect(h).toHaveBeenCalledOnce();
    await expect(api('/api/x', { expect401: true })).rejects.toBeInstanceOf(ApiError);
    expect(h).toHaveBeenCalledOnce();
  });
});

describe('theme', () => {
  afterEach(() => {
    localStorage.removeItem('cw.theme');
    document.documentElement.removeAttribute('data-theme');
  });
  it('defaults to light (ignores the OS) and persists the choice', () => {
    expect(getThemePref()).toBe('light');
    applyTheme();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    setThemePref('dark');
    expect(getThemePref()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('cw.theme')).toBe('dark');
  });
});
