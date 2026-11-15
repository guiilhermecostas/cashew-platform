import { act, configure, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHELL_SETTLED_EVENT, beginShellAnimation, isShellAnimating } from '../lib/shell';
import { mockApi, renderApp, session } from '../test/helpers';

configure({ asyncUtilTimeout: 6000 });
vi.setConfig({ testTimeout: 20000 });
beforeEach(() => localStorage.removeItem('cw.sidebar'));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.removeItem('cw.sidebar');
});

describe('sidebar', () => {
  it('collapses to an icon rail that stays usable (not inert) and navigates', async () => {
    const user = userEvent.setup();
    mockApi((url) => (url.startsWith('/api/auth/session') ? { body: session() } : url.startsWith('/api/') ? { body: {} } : undefined));
    const { router } = renderApp('/home');
    const toggle = await screen.findByRole('button', { name: 'Collapse sidebar' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(toggle);
    const expand = await screen.findByRole('button', { name: 'Expand sidebar' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('.shell')).toHaveAttribute('data-collapsed', 'true');
    expect((document.getElementById('sidebar') as HTMLElement & { inert: boolean }).inert).toBeFalsy(); // regression: the rail was inert
    expect(localStorage.getItem('cw.sidebar')).toBe('1'); // UI preference only

    await user.click(screen.getByRole('link', { name: 'Payments' })); // accessible name survives the collapsed state
    expect(router.state.location.pathname).toBe('/payments');
  });
});

describe('shell animation coordination', () => {
  it('flags the animation, fires one settle event, and rapid toggles extend the window', () => {
    vi.useFakeTimers();
    const settled = vi.fn();
    window.addEventListener(SHELL_SETTLED_EVENT, settled);
    beginShellAnimation();
    expect(isShellAnimating()).toBe(true);
    act(() => vi.advanceTimersByTime(200));
    beginShellAnimation(); // toggled again mid-animation
    act(() => vi.advanceTimersByTime(200));
    expect(isShellAnimating()).toBe(true);
    expect(settled).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(100));
    expect(isShellAnimating()).toBe(false);
    expect(settled).toHaveBeenCalledTimes(1);
    window.removeEventListener(SHELL_SETTLED_EVENT, settled);
  });
});

describe('notifications panel', () => {
  it('opens from the bell and its empty state is text only: no icon above the message', async () => {
    const user = userEvent.setup();
    mockApi((url) =>
      url.startsWith('/api/auth/session')
        ? { body: session() }
        : url.startsWith('/api/notifications')
          ? { body: { data: [], nextCursor: null, unread: 0 } }
          : url.startsWith('/api/')
            ? { body: {} }
            : undefined,
    );
    renderApp('/home');
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    const empty = document.querySelector('.popover-empty')!;
    expect(empty).toHaveTextContent("You're all caught up");
    expect(empty).toHaveTextContent('New activity on your account will show up here.');
    expect(empty.querySelector('svg')).toBeNull(); // clean: only the text
  });
});
