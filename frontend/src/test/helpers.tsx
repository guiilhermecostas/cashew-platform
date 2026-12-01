import { render } from '@testing-library/react';
import { RouterProvider } from 'react-router-dom';
import { vi } from 'vitest';
import { TEAM_PERMISSIONS, teamLabelFor, teamPermissionsFor, type SessionDto, type TeamPermission, type TeamRole } from '@cashew/shared';
import { Providers } from '../app/providers';
import { setActiveLocale, type LocaleCode } from '../i18n';
import { createTestRouter } from '../app/router';

/** What the server sends for someone's place on the account: the owner holds everything, a member exactly the list. */
export const ownerAccess = (): SessionDto['access'] => ({ role: 'owner', label: 'Owner', permissions: [...TEAM_PERMISSIONS] });
export const memberAccess = (permissions: TeamPermission[], role: Exclude<TeamRole, 'owner'> = 'member'): SessionDto['access'] => {
  const held = teamPermissionsFor(role, permissions);
  return { role, label: teamLabelFor(role, held), permissions: held };
};
/** A session of a team member holding only these permissions. */
export const memberSession = (permissions: TeamPermission[], over: Partial<SessionDto['user']> = {}): SessionDto => ({
  ...session(over),
  access: memberAccess(permissions),
});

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
  account: { id: 'acct_1', kycStatus: 'not_started', liveEnabled: false, blocked: false, faceCheckPending: false, ...account },
  access: ownerAccess(),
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

/** The same, in another language: loads its catalogue first (as the real app does), so the first render is already in that language. */
export async function renderAppIn(path: string, language: LocaleCode) {
  await setActiveLocale(language);
  const router = createTestRouter([path]);
  const utils = render(
    <Providers language={language}>
      <RouterProvider router={router} />
    </Providers>,
  );
  return { router, ...utils };
}

export function renderApp(path: string) {
  const router = createTestRouter([path]);
  const utils = render(
    <Providers>
      <RouterProvider router={router} />
    </Providers>,
  );
  return { router, ...utils };
}
