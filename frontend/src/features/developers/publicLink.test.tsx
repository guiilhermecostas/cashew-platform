import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session, unauthorized } from '../../test/helpers';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

afterEach(() => vi.restoreAllMocks());

describe('the public link row of the Documentation tab', () => {
  const open = async (tab: string) => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/developers/keys' || url === '/api/developers/webhooks') return { body: { data: [] } };
      return undefined;
    });
    renderApp(`/developers?tab=${tab}`);
    await screen.findByRole('tablist', { name: 'Developer sections' });
  };

  it('shows the address of the public documentation with a Copy button, and copies exactly that address', async () => {
    const user = userEvent.setup();
    await open('docs');
    const url = `${window.location.origin}/docs`;
    const link = await screen.findByRole('link', { name: url });
    expect(link).toHaveAttribute('href', '/docs');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('Public link')).toBeInTheDocument();
    expect(screen.getByText(/without an account/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy the public documentation link' }));
    expect(await navigator.clipboard.readText()).toBe(url);
  });

  it('is only on the Documentation tab, and the dashboard keeps its own links (/developers?tab=docs&doc=…)', async () => {
    await open('docs');
    expect(await screen.findByRole('article', { name: 'API documentation' })).toBeInTheDocument();
    for (const a of document.querySelectorAll<HTMLAnchorElement>('.docs a[href*="doc="]'))
      expect(a.getAttribute('href')).toMatch(/^\/developers\?tab=docs&doc=/);
    expect(document.body.innerHTML).not.toContain('href="/docs?doc=');
  });

  it('does not appear on the other tabs', async () => {
    await open('example');
    await screen.findByRole('heading', { level: 2, name: /Example projects/ });
    expect(screen.queryByText('Public link')).not.toBeInTheDocument();
  });
});

describe('the entry point on the sign-in screens', () => {
  it('offers a Documentation link next to Terms and Privacy', async () => {
    mockApi((url) => (url === '/api/auth/session' ? unauthorized : undefined));
    renderApp('/login');
    const legal = await screen.findByRole('navigation', { name: 'Legal' });
    expect(
      within(legal)
        .getAllByRole('link')
        .map((a) => [a.textContent, a.getAttribute('href')]),
    ).toEqual([
      ['Documentation', '/docs'],
      ['Terms', '/terms'],
      ['Privacy', '/privacy'],
    ]);
  });
});
