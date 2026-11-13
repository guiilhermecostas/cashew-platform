import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session } from '../../test/helpers';

vi.setConfig({ testTimeout: 20000 });
configure({ asyncUtilTimeout: 6000 });
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem('cw.mode');
});

const key = (over = {}) => ({
  id: 'key_1',
  name: 'Server',
  mode: 'test',
  prefix: 'sk_test_',
  last4: 'abcd',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
  ...over,
});

describe('developers page', () => {
  it('lists keys masked, with mode and status', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/developers/keys')
        return { body: { data: [key(), key({ id: 'key_2', name: 'Old', last4: 'wxyz', revokedAt: '2026-02-01T00:00:00.000Z' })] } };
      return undefined;
    });
    renderApp('/developers');
    expect(await screen.findByText('sk_test_••••abcd')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText(/Revoked/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Revoke / })).toHaveLength(1);
  });

  it('shows the new secret exactly once and clears it when closed', async () => {
    const user = userEvent.setup();
    const secret = 'sk_test_SUPERSECRETVALUE123';
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/developers/keys' && init.method === 'POST') return { status: 201, body: { key: key({ name: 'CI' }), secret } };
      if (url === '/api/developers/keys') return { body: { data: [] } };
      return undefined;
    });
    renderApp('/developers');
    await user.click((await screen.findAllByRole('button', { name: 'Create key' }))[0]!);
    const dlg = await screen.findByRole('dialog', { name: 'Create API key' });
    // No mode picker: the key is created in the mode selected in the header (Test by default).
    expect(within(dlg).queryByRole('radio')).not.toBeInTheDocument();
    expect(within(dlg).getByText(/created in Test mode/)).toBeInTheDocument();
    expect(within(dlg).getByText(/Test keys never touch real money/)).toBeInTheDocument();
    await user.type(within(dlg).getByLabelText('Key name'), 'CI');
    await user.click(within(dlg).getByRole('button', { name: 'Create key' }));
    const shown = await screen.findByRole('dialog', { name: /Your test API key/ });
    expect(within(shown).getByText(secret)).toBeInTheDocument();
    expect(within(shown).getByText('Copy your key now — you won’t see it again')).toBeInTheDocument();
    expect(m.calls.find((c) => c.method === 'POST' && c.url === '/api/developers/keys')!.body).toEqual({ name: 'CI', mode: 'test' });
    await user.click(within(shown).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByText(secret)).not.toBeInTheDocument());
    expect(document.body.textContent).not.toContain(secret);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(secret);
  });

  it('asks for the password when a live key needs step-up auth, then retries', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    localStorage.setItem('cw.mode', 'live'); // the header's Live selection
    const m = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session({}, { kycStatus: 'approved', liveEnabled: true }) };
      if (url === '/api/auth/reauth') return { body: { ok: true } };
      if (url === '/api/developers/keys' && init.method === 'POST') {
        attempts += 1;
        return attempts === 1
          ? { status: 403, body: { error: { code: 'recent_auth_required', message: 'Confirm your password.' } } }
          : { status: 201, body: { key: key({ mode: 'live', prefix: 'sk_live_' }), secret: 'sk_live_XYZ' } };
      }
      if (url === '/api/developers/keys') return { body: { data: [] } };
      return undefined;
    });
    renderApp('/developers');
    await user.click((await screen.findAllByRole('button', { name: 'Create key' }))[0]!);
    const dlg = await screen.findByRole('dialog', { name: 'Create API key' });
    expect(within(dlg).queryByRole('radio')).not.toBeInTheDocument();
    expect(within(dlg).getByText(/created in Live mode/)).toBeInTheDocument();
    await user.type(within(dlg).getByLabelText('Key name'), 'Prod');
    await user.click(within(dlg).getByRole('button', { name: 'Create key' }));
    const re = await screen.findByRole('dialog', { name: 'Confirm your password' });
    await user.type(within(re).getByLabelText('Password'), 'correct horse battery');
    await user.click(within(re).getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('sk_live_XYZ')).toBeInTheDocument();
    expect(m.calls.find((c) => c.url === '/api/auth/reauth')!.body).toEqual({ password: 'correct horse battery' });
    expect(attempts).toBe(2);
    const posts = m.calls.filter((c) => c.method === 'POST' && c.url === '/api/developers/keys');
    expect(posts.map((c) => c.body)).toEqual([
      { name: 'Prod', mode: 'live' },
      { name: 'Prod', mode: 'live' },
    ]);
  });

  it('shows API validation errors for webhook URLs', async () => {
    const user = userEvent.setup();
    mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/developers/webhooks' && init.method === 'POST')
        return {
          status: 400,
          body: {
            error: {
              code: 'validation_error',
              message: 'Invalid request.',
              fields: { url: 'That address points to a private network and is not allowed.' },
            },
          },
        };
      if (url.startsWith('/api/developers/webhooks')) return { body: { data: [] } };
      return undefined;
    });
    renderApp('/developers?tab=webhooks');
    await user.click((await screen.findAllByRole('button', { name: 'Add endpoint' }))[0]!);
    const dlg = await screen.findByRole('dialog', { name: 'Add webhook endpoint' });
    await user.type(within(dlg).getByLabelText('Endpoint URL'), 'http://x.test');
    await user.click(within(dlg).getByRole('button', { name: 'Add endpoint' }));
    expect(await within(dlg).findByText('The URL must start with https://')).toBeInTheDocument(); // client-side, shared schema
    await user.clear(within(dlg).getByLabelText('Endpoint URL'));
    await user.type(within(dlg).getByLabelText('Endpoint URL'), 'https://10.0.0.1/hook');
    await user.click(within(dlg).getByRole('button', { name: 'Add endpoint' }));
    expect(await within(dlg).findByText('That address points to a private network and is not allowed.')).toBeInTheDocument();
  });
});
