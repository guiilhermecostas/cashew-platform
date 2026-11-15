import { configure, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session } from '../../test/helpers';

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
