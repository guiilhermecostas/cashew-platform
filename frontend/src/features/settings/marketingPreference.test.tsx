import { configure, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session } from '../../test/helpers';

// The page is a lazy chunk (it pulls in the phone-number library): load it once up front so the first test does not pay for it.
beforeAll(async () => {
  await import('./SettingsPage');
}, 120000);

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

function setup(optIn: boolean) {
  let current = optIn;
  const puts: unknown[] = [];
  const api = mockApi((url, init) => {
    if (url.startsWith('/api/auth/session')) return { body: session() };
    if (url === '/api/account/marketing' && (init.method ?? 'GET') === 'GET') return { body: { optIn: current } };
    if (url === '/api/account/marketing' && init.method === 'PUT') {
      const b = JSON.parse(String(init.body)) as { optIn: boolean };
      puts.push(b);
      current = b.optIn;
      return { body: { optIn: current } };
    }
    if (url.startsWith('/api/notifications')) return { body: { data: [], nextCursor: null, unread: 0 } };
    return url.startsWith('/api/') ? { body: {} } : undefined;
  });
  return { api, puts };
}

describe('Settings > Profile > E-mail preferences', () => {
  it('is off for someone who never opted in, and turning it on is saved', async () => {
    const user = userEvent.setup();
    const { puts } = setup(false);
    renderApp('/settings');
    const box = await screen.findByRole('checkbox', { name: 'Send me product updates and offers' });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/Account, security and payment e-mails are always sent/)).toBeInTheDocument();
    await user.click(box);
    await waitFor(() => expect(puts).toEqual([{ optIn: true }]));
    await waitFor(() => expect(box).toBeChecked());
  });

  it('shows an opted-in person as ticked and turning it off is saved', async () => {
    const user = userEvent.setup();
    const { puts } = setup(true);
    renderApp('/settings');
    const box = await screen.findByRole('checkbox', { name: 'Send me product updates and offers' });
    await waitFor(() => expect(box).toBeChecked());
    await user.click(box);
    await waitFor(() => expect(puts).toEqual([{ optIn: false }]));
  });
});

describe('Settings > Profile layout', () => {
  it('keeps the e-mail preferences card inside the same grid as the other profile cards (same width, same spacing)', async () => {
    setup(false);
    renderApp('/settings');
    await screen.findByRole('checkbox', { name: 'Send me product updates and offers' });
    await screen.findByRole('heading', { name: 'Sale notifications' });
    const grid = document.querySelector('.settings')!;
    const titles = [...grid.querySelectorAll(':scope > .card .card-head h2, :scope > .card .card-head h3')].map((h) => h.textContent);
    // Profile, Email, E-mail preferences, Sale notifications, Legal: all direct children of ONE `.settings` grid
    expect(titles).toEqual(['Profile', 'Email', 'E-mail preferences', 'Sale notifications', 'Legal']);
    expect(document.querySelectorAll('.settings')).toHaveLength(1);
  });

  it('puts the explanation under the checkbox label and links it to the control for assistive technology', async () => {
    setup(false);
    renderApp('/settings');
    const box = await screen.findByRole('checkbox', { name: 'Send me product updates and offers' });
    expect(box).toHaveAccessibleDescription('You can change this at any time. Every update also has an unsubscribe link.');
    expect(box.closest('.check')!.querySelector('.field-hint')).toBeInTheDocument();
  });
});
