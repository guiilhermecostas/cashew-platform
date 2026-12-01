import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/helpers';
import { inFuture, merchant, mockStaffApi, ok, payoutAccount, staffSession, type Routes } from '../../test/admin';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

const ID = 'acct_merchant_0000001';
const owner = merchant().owner;
const detail = () => ({
  ...merchant(),
  kycSubmittedAt: '2026-04-01T09:00:00.000Z',
  kycReviewedAt: '2026-04-02T09:00:00.000Z',
  kycRejectionReason: null,
  blockedBy: null,
  blockReason: null,
  users: [owner],
  payoutAccounts: [payoutAccount()],
  live: [],
  recentPayments: [],
  recentActivity: [],
});
const URL_RESET = `/api/admin/merchants/${ID}/users/${owner.userId}/password-reset`;
const route = (role: Parameters<typeof staffSession>[0], extra: Routes = {}, session = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession(role, { stepUpUntil: inFuture(), ...session }) },
  [`GET /api/admin/merchants/${ID}`]: { body: detail() },
  ...extra,
});
const sent = { userId: owner.userId, sentTo: 'a***@example.com', expiresInMinutes: 30 };

describe('send a password reset from the merchant page', () => {
  it('administrators see the button next to each person; support and reviewers do not (the server would refuse it)', async () => {
    mockStaffApi(route('admin'));
    renderApp(`/admin/merchants/${ID}`);
    const people = await screen.findByRole('region', { name: 'People' });
    expect(within(people).getByRole('button', { name: `Send password reset to ${owner.name}` })).toBeInTheDocument();
  });

  it.each(['support', 'reviewer'] as const)('%s sees no button', async (role) => {
    mockStaffApi(route(role));
    renderApp(`/admin/merchants/${ID}`);
    const people = await screen.findByRole('region', { name: 'People' });
    expect(within(people).queryByRole('button')).not.toBeInTheDocument();
  });

  it('asks to confirm, names the address on file, says the link is never shown, then sends with the CSRF token', async () => {
    const m = mockStaffApi(route('admin', { [`POST ${URL_RESET}`]: { body: sent } }));
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: `Send password reset to ${owner.name}` }));
    const dialog = await screen.findByRole('dialog', { name: 'Send a password reset?' });
    expect(within(dialog).getByText(new RegExp(owner.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeInTheDocument();
    expect(within(dialog).getByText(/You will not see the link/)).toBeInTheDocument();
    expect(within(dialog).getByText(/expires in 30 minutes/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/password-reset'))).toBe(false); // opening the dialog sends nothing

    await userEvent.click(within(dialog).getByRole('button', { name: 'Send e-mail' }));
    await waitFor(() => expect(m.calls.some((c) => c.url.endsWith('/password-reset'))).toBe(true));
    const call = m.calls.find((c) => c.url.endsWith('/password-reset'))!;
    expect(call.method).toBe('POST');
    expect(call.headers['x-csrf-token']).toBe('staff-csrf-1');
    expect(await screen.findByText(`Reset e-mail sent to ${owner.email}`)).toBeInTheDocument();
  });

  it('asks for a fresh authenticator code first when the window is closed, and sends nothing before it is accepted', async () => {
    let stepped = false;
    const m = mockStaffApi(
      route(
        'admin',
        {
          'GET /api/admin/auth/session': () => ({ body: staffSession('admin', { stepUpUntil: stepped ? inFuture() : null }) }),
          'POST /api/admin/auth/reauth': () => {
            stepped = true;
            return ok;
          },
          [`POST ${URL_RESET}`]: { body: sent },
        },
        { stepUpUntil: null },
      ),
    );
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: `Send password reset to ${owner.name}` }));
    const dialog = await screen.findByRole('dialog', { name: 'Send a password reset?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send e-mail' }));
    expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/password-reset'))).toBe(false);
    await userEvent.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send e-mail' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const urls = m.calls.map((c) => `${c.method} ${c.url}`);
    expect(urls.indexOf('POST /api/admin/auth/reauth')).toBeLessThan(urls.indexOf(`POST ${URL_RESET}`));
  });

  it('shows the server’s reason inside the dialog when it refuses (for example the hourly limit), and keeps it open', async () => {
    mockStaffApi(
      route('admin', {
        [`POST ${URL_RESET}`]: {
          status: 429,
          body: {
            error: { code: 'rate_limited', message: 'A reset e-mail was already sent to this person several times in the last hour.' },
          },
        },
      }),
    );
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: `Send password reset to ${owner.name}` }));
    const dialog = await screen.findByRole('dialog', { name: 'Send a password reset?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send e-mail' }));
    expect(await within(dialog).findByText(/several times in the last hour/)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Send a password reset?' })).toBeInTheDocument();
  });

  it('does not send twice when the button is pressed twice', async () => {
    const m = mockStaffApi(route('admin', { [`POST ${URL_RESET}`]: { body: sent } }));
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: `Send password reset to ${owner.name}` }));
    const dialog = await screen.findByRole('dialog', { name: 'Send a password reset?' });
    await userEvent.dblClick(within(dialog).getByRole('button', { name: 'Send e-mail' }));
    await waitFor(() => expect(m.calls.filter((c) => c.url.endsWith('/password-reset'))).toHaveLength(1));
  });
});
