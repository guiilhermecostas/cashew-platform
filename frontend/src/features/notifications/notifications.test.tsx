import { act, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session } from '../../test/helpers';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const item = (over: Record<string, unknown> = {}) => ({
  id: 'ntf_aaaaaaaaaaaaaaaaaaaa',
  title: 'Your account is verified',
  body: 'Live mode is unlocked.',
  kind: 'success',
  link: '/balances',
  createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  read: false,
  ...over,
});

function setup(
  first: { data: unknown[]; unread: number },
  extra: (url: string, init: RequestInit) => ReturnType<Parameters<typeof mockApi>[0]> = () => undefined,
) {
  return mockApi((url, init) => {
    if (url.startsWith('/api/auth/session')) return { body: session() };
    if (url.startsWith('/api/notifications') && (init.method ?? 'GET') === 'GET') return { body: { ...first, nextCursor: null } };
    const r = extra(url, init);
    if (r) return r;
    return url.startsWith('/api/') ? { body: {} } : undefined;
  });
}

describe('the bell', () => {
  it('has no badge and an icon-free empty state when nothing is new', async () => {
    const user = userEvent.setup();
    setup({ data: [], unread: 0 });
    renderApp('/home');
    const bell = await screen.findByRole('button', { name: 'Notifications' });
    expect(within(bell).queryByText(/^\d/)).not.toBeInTheDocument();
    await user.click(bell);
    const panel = await screen.findByRole('region', { name: 'Notifications' });
    expect(within(panel).getByText("You're all caught up")).toBeInTheDocument();
    expect(panel.querySelector('.popover-empty svg')).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument();
  });

  it('shows the unread count, spoken as "3 unread", and caps it at 9+', async () => {
    setup({ data: [item()], unread: 3 });
    renderApp('/home');
    const bell = await screen.findByRole('button', { name: 'Notifications, 3 unread' });
    expect(within(bell).getByText('3')).toBeInTheDocument();
  });

  it('caps a long count visually', async () => {
    setup({ data: [item()], unread: 25 });
    renderApp('/home');
    const bell = await screen.findByRole('button', { name: 'Notifications, 25 unread' });
    expect(within(bell).getByText('9+')).toBeInTheDocument();
  });

  it('lists the notifications as plain text (markup is shown, never interpreted)', async () => {
    const user = userEvent.setup();
    setup({ data: [item({ title: '<b>Hello</b>', body: '<img src=x onerror=alert(1)>', link: null })], unread: 1 });
    renderApp('/home');
    await user.click(await screen.findByRole('button', { name: /Notifications/ }));
    const panel = await screen.findByRole('region', { name: 'Notifications' });
    expect(within(panel).getByText('<b>Hello</b>')).toBeInTheDocument();
    expect(within(panel).getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    expect(panel.querySelector('b, img')).toBeNull();
  });

  it('opens the link through the router and marks that one as read', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    setup({ data: [item()], unread: 1 }, (url, init) => {
      if ((init.method ?? 'GET') === 'POST') {
        calls.push(url);
        return { body: { ok: true } };
      }
      return undefined;
    });
    const { router } = renderApp('/home');
    await user.click(await screen.findByRole('button', { name: /Notifications/ }));
    await user.click(await screen.findByRole('link', { name: /Your account is verified/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/balances'));
    expect(calls).toEqual(['/api/notifications/ntf_aaaaaaaaaaaaaaaaaaaa/read']);
  });

  it('a notification without a link is a button that only marks it read; a read one is inert', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    setup(
      {
        data: [
          item({ id: 'ntf_bbbbbbbbbbbbbbbbbbbb', link: null }),
          item({ id: 'ntf_cccccccccccccccccccc', title: 'Old news', link: null, read: true }),
        ],
        unread: 1,
      },
      (url, init) => {
        if ((init.method ?? 'GET') === 'POST') {
          calls.push(url);
          return { body: { ok: true } };
        }
        return undefined;
      },
    );
    renderApp('/home');
    await user.click(await screen.findByRole('button', { name: /Notifications/ }));
    expect(await screen.findByRole('button', { name: /Old news/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Your account is verified/ }));
    await waitFor(() => expect(calls).toEqual(['/api/notifications/ntf_bbbbbbbbbbbbbbbbbbbb/read']));
  });

  it('"Mark all as read" appears only with unread items and posts once', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    setup({ data: [item()], unread: 2 }, (url, init) => {
      if ((init.method ?? 'GET') === 'POST') {
        calls.push(url);
        return { body: { updated: 2 } };
      }
      return undefined;
    });
    renderApp('/home');
    await user.click(await screen.findByRole('button', { name: /Notifications/ }));
    await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(calls).toEqual(['/api/notifications/read-all']));
  });

  it('says so, with a retry, when the list cannot be loaded', async () => {
    const user = userEvent.setup();
    mockApi((url) => {
      if (url.startsWith('/api/auth/session')) return { body: session() };
      if (url.startsWith('/api/notifications')) return { status: 500, body: { error: { code: 'internal_error', message: 'x' } } };
      return url.startsWith('/api/') ? { body: {} } : undefined;
    });
    renderApp('/home');
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    const panel = await screen.findByRole('region', { name: 'Notifications' });
    expect(await within(panel).findByText('We could not load your notifications')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('asks again about once a minute while the page stays open', async () => {
    let reads = 0;
    mockApi((url) => {
      if (url.startsWith('/api/auth/session')) return { body: session() };
      if (url.startsWith('/api/notifications')) {
        reads++;
        return { body: { data: [], nextCursor: null, unread: reads > 1 ? 4 : 0 } };
      }
      return url.startsWith('/api/') ? { body: {} } : undefined;
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp('/home');
    await screen.findByRole('button', { name: 'Notifications' });
    expect(reads).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(await screen.findByRole('button', { name: 'Notifications, 4 unread' })).toBeInTheDocument();
    expect(reads).toBeGreaterThanOrEqual(2);
  });
});
