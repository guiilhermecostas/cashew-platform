import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '../app/providers';
import { mockApi, session, unauthorized } from '../test/helpers';
import { AUTH_CHANNEL, AUTH_STORAGE_KEY } from './authSync';
import { getCsrfToken } from './api';
import { useSession } from './session';

/** In-memory BroadcastChannel: delivers to every OTHER instance with the same name (like a real browser). */
class FakeChannel {
  static all: FakeChannel[] = [];
  static posted: unknown[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  constructor(public name: string) {
    FakeChannel.all.push(this);
  }
  postMessage(data: unknown) {
    FakeChannel.posted.push(data);
    for (const c of FakeChannel.all) if (c !== this && c.name === this.name) c.onmessage?.({ data } as MessageEvent);
  }
  close() {
    FakeChannel.all = FakeChannel.all.filter((c) => c !== this);
  }
}

function Probe({ id }: { id: string }) {
  const s = useSession();
  return (
    <div>
      <span data-testid={`${id}-status`}>{s.status}</span>
      <button onClick={() => void s.logout()}>logout-{id}</button>
    </div>
  );
}

beforeEach(() => {
  FakeChannel.all = [];
  FakeChannel.posted = [];
  vi.stubGlobal('BroadcastChannel', FakeChannel);
});
afterEach(() => vi.unstubAllGlobals());

describe('multi-tab sign-out sync', () => {
  it('broadcasts only the event type on sign-out and clears the other tab', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/auth/logout') return { body: { ok: true } };
      return undefined;
    });
    render(
      <>
        <Providers>
          <Probe id="a" />
        </Providers>
        <Providers>
          <Probe id="b" />
        </Providers>
      </>,
    );
    await waitFor(() => expect(screen.getByTestId('a-status')).toHaveTextContent('authenticated'));
    await waitFor(() => expect(screen.getByTestId('b-status')).toHaveTextContent('authenticated'));
    expect(getCsrfToken()).toBe('csrf-token-123');

    act(() => screen.getByText('logout-a').click());
    await waitFor(() => expect(screen.getByTestId('a-status')).toHaveTextContent('anonymous'));
    await waitFor(() => expect(screen.getByTestId('b-status')).toHaveTextContent('anonymous'));
    expect(getCsrfToken()).toBeNull();
    // payload is the event type and nothing else (the other tab did not re-broadcast either)
    expect(FakeChannel.posted).toEqual([{ type: 'logout' }]);
  });

  it('a simulated incoming logout message clears the session; unknown messages are ignored', async () => {
    mockApi((url) => (url === '/api/auth/session' ? { body: session() } : undefined));
    render(
      <Providers>
        <Probe id="a" />
      </Providers>,
    );
    await waitFor(() => expect(screen.getByTestId('a-status')).toHaveTextContent('authenticated'));
    const ch = FakeChannel.all[0]!;
    expect(ch.name).toBe(AUTH_CHANNEL);
    act(() => ch.onmessage?.({ data: { type: 'bogus', user: 'x' } } as MessageEvent));
    expect(screen.getByTestId('a-status')).toHaveTextContent('authenticated');
    act(() => ch.onmessage?.({ data: { type: 'logout' } } as MessageEvent));
    expect(screen.getByTestId('a-status')).toHaveTextContent('anonymous');
    expect(getCsrfToken()).toBeNull();
  });

  it('an incoming login message re-reads the session', async () => {
    let signedIn = false;
    const api = mockApi((url) => (url === '/api/auth/session' ? (signedIn ? { body: session() } : unauthorized) : undefined));
    render(
      <Providers>
        <Probe id="a" />
      </Providers>,
    );
    await waitFor(() => expect(screen.getByTestId('a-status')).toHaveTextContent('anonymous'));
    signedIn = true;
    act(() => FakeChannel.all[0]!.onmessage?.({ data: { type: 'login' } } as MessageEvent));
    await waitFor(() => expect(screen.getByTestId('a-status')).toHaveTextContent('authenticated'));
    expect(api.calls.filter((c) => c.url === '/api/auth/session')).toHaveLength(2);
  });

  it('falls back to the storage event (type only) when BroadcastChannel is missing', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    mockApi((url) => (url === '/api/auth/session' ? { body: session() } : undefined));
    render(
      <Providers>
        <Probe id="a" />
      </Providers>,
    );
    await waitFor(() => expect(screen.getByTestId('a-status')).toHaveTextContent('authenticated'));
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: AUTH_STORAGE_KEY, newValue: 'logout:1' }));
    });
    expect(screen.getByTestId('a-status')).toHaveTextContent('anonymous');
    expect(localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
  });
});

describe('back/forward cache', () => {
  it('re-validates the session when a page is restored from bfcache (stale data → anonymous)', async () => {
    let signedIn = true;
    const api = mockApi((url) => (url === '/api/auth/session' ? (signedIn ? { body: session() } : unauthorized) : undefined));
    render(
      <Providers>
        <Probe id="a" />
      </Providers>,
    );
    await waitFor(() => expect(screen.getByTestId('a-status')).toHaveTextContent('authenticated'));
    const before = api.calls.length;

    // a normal pageshow does nothing
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    });
    expect(api.calls.length).toBe(before);

    signedIn = false; // signed out while this page sat in the bfcache
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await waitFor(() => expect(screen.getByTestId('a-status')).toHaveTextContent('anonymous'));
    expect(getCsrfToken()).toBeNull();
  });
});
