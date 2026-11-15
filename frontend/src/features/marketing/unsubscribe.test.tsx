import { configure, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, unauthorized } from '../../test/helpers';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

const TOKEN = 'usr_' + 'A'.repeat(22) + '.' + 'B'.repeat(22);

describe('/unsubscribe', () => {
  it('changes nothing until the person confirms (mail scanners open links), then posts the signed token once', async () => {
    const user = userEvent.setup();
    const posts: unknown[] = [];
    mockApi((url, init) => {
      if (url.startsWith('/api/auth/session')) return unauthorized;
      if (url === '/api/marketing/unsubscribe') {
        posts.push(JSON.parse(String(init.body)));
        return { body: { ok: true } };
      }
      return undefined;
    });
    renderApp(`/unsubscribe?token=${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Unsubscribe from product updates?' })).toBeInTheDocument();
    expect(posts).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Unsubscribe' }));
    expect(await screen.findByRole('heading', { name: 'You are unsubscribed' })).toBeInTheDocument();
    expect(posts).toEqual([{ token: TOKEN }]);
    expect(screen.getByText(/Account and security e-mails are not affected/)).toBeInTheDocument();
  });

  it('a missing or damaged link says it is not valid and never calls the server', async () => {
    const posts: string[] = [];
    mockApi((url) => {
      if (url.startsWith('/api/auth/session')) return unauthorized;
      if (url === '/api/marketing/unsubscribe') posts.push(url);
      return undefined;
    });
    renderApp('/unsubscribe');
    expect(await screen.findByRole('heading', { name: 'This link is not valid' })).toBeInTheDocument();
    expect(posts).toHaveLength(0);
  });

  it('a link the server refuses ends on the same "not valid" page, a network fault offers another try', async () => {
    const user = userEvent.setup();
    let first = true;
    mockApi((url) => {
      if (url.startsWith('/api/auth/session')) return unauthorized;
      if (url === '/api/marketing/unsubscribe') {
        if (first) {
          first = false;
          return { status: 500, body: { error: { code: 'internal_error', message: 'x' } } };
        }
        return { status: 400, body: { error: { code: 'token_invalid', message: 'This unsubscribe link is not valid.' } } };
      }
      return undefined;
    });
    renderApp(`/unsubscribe?token=${TOKEN}`);
    await user.click(await screen.findByRole('button', { name: 'Unsubscribe' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not complete this');
    await user.click(screen.getByRole('button', { name: 'Unsubscribe' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'This link is not valid' })).toBeInTheDocument());
  });
});
