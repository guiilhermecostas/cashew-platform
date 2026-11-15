import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session } from '../test/helpers';
import {
  FALLBACK_DELAY_MS,
  LazyFallback,
  loaders,
  prefetchLikelyRoutes,
  prefetchRoute,
  resetPrefetchState,
  routeKeyOf,
  whenIdle,
} from './lazyRoutes';

const stub = { default: () => null };
const spyAll = () => ({
  payments: vi.spyOn(loaders, 'payments').mockResolvedValue(stub),
  balances: vi.spyOn(loaders, 'balances').mockResolvedValue(stub),
  developers: vi.spyOn(loaders, 'developers').mockResolvedValue(stub),
  settings: vi.spyOn(loaders, 'settings').mockResolvedValue(stub),
  kpi: vi.spyOn(loaders, 'kpi').mockResolvedValue(stub),
  onboarding: vi.spyOn(loaders, 'onboarding').mockResolvedValue(stub),
});

beforeEach(() => resetPrefetchState());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('which chunk a path belongs to', () => {
  it('maps the app routes, with sub-paths and query strings, and ignores everything else', () => {
    expect(routeKeyOf('/payments')).toBe('payments');
    expect(routeKeyOf('/payments?payment=pay_1')).toBe('payments');
    expect(routeKeyOf('/kpi/sales')).toBe('kpi');
    expect(routeKeyOf('/settings?tab=security')).toBe('settings');
    expect(routeKeyOf('/developers')).toBe('developers');
    expect(routeKeyOf('/onboarding')).toBe('onboarding');
    expect(routeKeyOf('/home')).toBeNull(); // the dashboard is part of the first screen
    expect(routeKeyOf('/paymentsx')).toBeNull();
    expect(routeKeyOf('/admin/overview')).toBeNull(); // the staff console is never prefetched for merchants
  });
});

describe('prefetchRoute', () => {
  it('starts the download once per page, however often it is asked', () => {
    const spies = spyAll();
    prefetchRoute('/payments');
    prefetchRoute('/payments?x=1');
    prefetchRoute('/payments');
    expect(spies.payments).toHaveBeenCalledTimes(1);
    expect(spies.balances).not.toHaveBeenCalled();
  });

  it('does nothing for paths that are not on-demand pages', () => {
    const spies = spyAll();
    prefetchRoute('/home');
    prefetchRoute('/login');
    for (const s of Object.values(spies)) expect(s).not.toHaveBeenCalled();
  });

  it('is silent when the download fails, and allows another try on the next hover', async () => {
    const spies = spyAll();
    spies.payments.mockRejectedValueOnce(new Error('offline'));
    expect(() => prefetchRoute('/payments')).not.toThrow();
    await act(async () => {
      await Promise.resolve();
    });
    prefetchRoute('/payments');
    expect(spies.payments).toHaveBeenCalledTimes(2);
  });

  it('respects data-saver and 2G connections', () => {
    const spies = spyAll();
    vi.stubGlobal('navigator', { ...navigator, connection: { saveData: true } });
    prefetchRoute('/balances');
    vi.stubGlobal('navigator', { ...navigator, connection: { effectiveType: '2g' } });
    prefetchRoute('/balances');
    expect(spies.balances).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { ...navigator, connection: { effectiveType: '4g' } });
    prefetchRoute('/balances');
    expect(spies.balances).toHaveBeenCalledTimes(1);
  });
});

describe('idle prefetch', () => {
  it('waits for an idle moment and warms only the small pages (payments, balances, settings, KPI)', () => {
    const spies = spyAll();
    let run: (() => void) | undefined;
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => {
      run = cb;
      return 1;
    });
    vi.stubGlobal('cancelIdleCallback', vi.fn());
    prefetchLikelyRoutes();
    expect(spies.payments).not.toHaveBeenCalled(); // nothing before the browser is idle
    run?.();
    expect(spies.payments).toHaveBeenCalledTimes(1);
    expect(spies.balances).toHaveBeenCalledTimes(1);
    expect(spies.settings).toHaveBeenCalledTimes(1);
    expect(spies.kpi).toHaveBeenCalledTimes(1);
    expect(spies.developers).not.toHaveBeenCalled(); // the heavy docs page waits for a hover or a click
    expect(spies.onboarding).not.toHaveBeenCalled();
  });

  it('can be cancelled (the layout unmounted before the browser was idle)', () => {
    const cancel = vi.fn();
    vi.stubGlobal('requestIdleCallback', () => 7);
    vi.stubGlobal('cancelIdleCallback', cancel);
    whenIdle(() => undefined)();
    expect(cancel).toHaveBeenCalledWith(7);
  });

  it('falls back to a timer where requestIdleCallback does not exist', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    const fn = vi.fn();
    whenIdle(fn);
    vi.advanceTimersByTime(1199);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('<LazyFallback />', () => {
  it('shows nothing at first (a quick chunk never flashes a spinner), then the spinner, and always reserves the height', () => {
    vi.useFakeTimers();
    const { container } = render(<LazyFallback />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(container.firstElementChild).toHaveStyle({ minHeight: '240px' });
    act(() => void vi.advanceTimersByTime(FALLBACK_DELAY_MS - 1));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(2));
    expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument();
  });

  it('cancels its timer when the page arrives first (no state update after unmount)', () => {
    vi.useFakeTimers();
    const { unmount } = render(<LazyFallback />);
    unmount();
    expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
  });
});

describe('the sidebar', () => {
  const setup = () => {
    mockApi((url) => (url === '/api/auth/session' ? { body: session() } : url.startsWith('/api/') ? { body: {} } : undefined));
  };

  it('starts fetching a page when its link is hovered, focused or touched, before the click', async () => {
    const spies = spyAll();
    vi.stubGlobal('requestIdleCallback', () => 1); // never fires: only the pointer matters here
    setup();
    renderApp('/home');
    const user = userEvent.setup();
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    const link = (name: string) => [...nav.querySelectorAll('a')].find((a) => a.textContent?.trim() === name)!;
    await user.hover(link('Developers'));
    expect(spies.developers).toHaveBeenCalledTimes(1);
    act(() => link('Settings').focus());
    expect(spies.settings).toHaveBeenCalledTimes(1);
    expect(spies.kpi).not.toHaveBeenCalled();
    await user.hover(link('KPI'));
    expect(spies.kpi).toHaveBeenCalledTimes(1);
  });

  it('warms the small pages once the browser is idle after the first screen', async () => {
    const spies = spyAll();
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => {
      cb();
      return 1;
    });
    setup();
    renderApp('/home');
    await screen.findByRole('navigation', { name: 'Main' });
    // the warm-up runs in an effect, a moment after the menu is on screen
    await waitFor(() => expect(spies.payments).toHaveBeenCalledTimes(1));
    expect(spies.balances).toHaveBeenCalledTimes(1);
    expect(spies.developers).not.toHaveBeenCalled();
  });
});
