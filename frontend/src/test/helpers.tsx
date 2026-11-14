import { render } from '@testing-library/react';
import { RouterProvider } from 'react-router-dom';
import { vi } from 'vitest';
import type { SessionDto } from '@cashew/shared';
import { Providers } from '../app/providers';
import { createTestRouter } from '../app/router';

export const session = (over: Partial<SessionDto['user']> = {}, account: Partial<SessionDto['account']> = {}): SessionDto => ({
  user: {
    id: 'usr_1',
    email: 'ada@example.com',
    firstName: 'Ada',
    lastName: 'Lovelace',
    phone: '+14155550134',
    emailVerified: true,
    mfaEnabled: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...over,
  },
  account: { id: 'acct_1', kycStatus: 'not_started', liveEnabled: false, blocked: false, ...account },
  csrfToken: 'csrf-token-123',
  expiresAt: '2099-01-01T00:00:00.000Z',
});

type Handler = (url: string, init: RequestInit) => { status?: number; body?: unknown; headers?: Record<string, string> } | undefined;

/** Replaces global fetch with a route table. Unhandled calls fail the test loudly. */
export function mockApi(handler: Handler) {
  const calls: Array<{ url: string; method: string; body: unknown; headers: Record<string, string> }> = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init.method ?? 'GET', body, headers: (init.headers ?? {}) as Record<string, string> });
    const r = handler(url, init);
    if (!r) throw new Error(`Unhandled fetch ${init.method ?? 'GET'} ${url}`);
    return new Response(JSON.stringify(r.body ?? {}), {
      status: r.status ?? 200,
      headers: { 'content-type': 'application/json', ...(r.headers ?? {}) },
    });
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}

export const unauthorized = { status: 401, body: { error: { code: 'unauthorized', message: 'Please sign in.' } } };

export function renderApp(path: string) {
  const router = createTestRouter([path]);
  const utils = render(
    <Providers>
      <RouterProvider router={router} />
    </Providers>,
  );
  return { router, ...utils };
}
