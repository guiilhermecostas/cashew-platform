import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/helpers';
import { inFuture, merchant, mockStaffApi, payoutAccount, staffSession, type Routes } from '../../test/admin';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

/** "Show address" on an approved wallet (ADR-0040): who sees the button, the code, what is shown, and that it is forgotten. */
const ID = 'acct_merchant_0000001';
const ADDRESS = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const wallet = (over = {}) =>
  payoutAccount({ id: 'bank_1', status: 'approved', reviewedBy: 'Rita Reviewer', reviewedAt: '2026-04-03T09:00:00.000Z', ...over });
const detail = (accounts: unknown[]) => ({
  ...merchant(),
  kycSubmittedAt: '2026-04-01T09:00:00.000Z',
  kycReviewedAt: '2026-04-02T09:00:00.000Z',
  kycRejectionReason: null,
  blockedBy: null,
  blockReason: null,
  users: [merchant().owner],
  payoutAccounts: accounts,
  live: [],
  recentPayments: [],
  recentActivity: [],
});
const route = (role: Parameters<typeof staffSession>[0], accounts: unknown[], extra: Routes = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession(role, { stepUpUntil: inFuture() }) },
  [`GET /api/admin/merchants/${ID}`]: { body: detail(accounts) },
  ...extra,
});
const REVEAL = '/api/admin/payout-accounts/bank_1/address';

describe('showing the address of an approved wallet', () => {
  it('the list shows only the masked label; members with payouts:process see the button on an approved wallet', async () => {
    mockStaffApi(route('reviewer', [wallet()]));
    renderApp(`/admin/merchants/${ID}`);
    const wallets = await screen.findByRole('region', { name: 'Payout wallets' });
    expect(within(wallets).getByText('Tron (TRC20) · TXyz12…9aBc')).toBeInTheDocument();
    expect(within(wallets).getByRole('button', { name: 'Show the address of Main wallet' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(ADDRESS);
  });

  it.each(['support'] as const)('%s (no payouts:process) has no button: the server would refuse it', async (role) => {
    mockStaffApi(route(role, [wallet()]));
    renderApp(`/admin/merchants/${ID}`);
    const wallets = await screen.findByRole('region', { name: 'Payout wallets' });
    expect(within(wallets).queryByRole('button', { name: /Show the address/ })).not.toBeInTheDocument();
  });

  it.each(['in_review', 'rejected'])('a wallet that is %s has nothing to send to: no button', async (status) => {
    mockStaffApi(route('admin', [wallet({ status })]));
    renderApp(`/admin/merchants/${ID}`);
    const wallets = await screen.findByRole('region', { name: 'Payout wallets' });
    expect(within(wallets).queryByRole('button', { name: /Show the address/ })).not.toBeInTheDocument();
  });

  it('asks first (nothing is sent by opening it), says it is recorded, then shows the address with a copy button, and forgets it when closed', async () => {
    const m = mockStaffApi(route('admin', [wallet()], { [`POST ${REVEAL}`]: { body: { network: 'tron', address: ADDRESS } } }));
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Show the address of Main wallet' }));
    const ask = await screen.findByRole('dialog', { name: 'Show the wallet address' });
    expect(within(ask).getByText(/recorded in the audit log/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/address'))).toBe(false);
    await userEvent.click(within(ask).getByRole('button', { name: 'Show address' }));
    const shown = await screen.findByRole('dialog', { name: 'Wallet address of Main wallet' });
    expect(within(shown).getByText(ADDRESS)).toBeInTheDocument();
    expect(within(shown).getByText(/Network: Tron/)).toBeInTheDocument();
    expect(within(shown).getByRole('button', { name: 'Copy wallet address' })).toBeInTheDocument();
    const call = m.calls.find((c) => c.url.endsWith('/address'))!;
    expect(call.method).toBe('POST');
    expect(call.headers['x-csrf-token']).toBe('staff-csrf-1');
    await userEvent.click(within(shown).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByText(ADDRESS)).not.toBeInTheDocument());
    expect(document.body.textContent).not.toContain(ADDRESS);
  });

  it('a Pix account says "Pix key"', async () => {
    mockStaffApi(
      route(
        'admin',
        [wallet({ kind: 'pix', network: null, pixKeyType: 'email', name: 'Pix of Grace', label: 'E-mail · g***@acme.test' })],
        {
          [`POST ${REVEAL}`]: { body: { network: null, address: 'grace@acme.test', pixKeyType: 'email' } },
        },
      ),
    );
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Show the Pix key of Pix of Grace' }));
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: 'Show the Pix key' })).getByRole('button', { name: 'Show key' }),
    );
    const shown = await screen.findByRole('dialog', { name: 'Pix key of Pix of Grace' });
    expect(within(shown).getByText('grace@acme.test')).toBeInTheDocument();
  });

  it('an answer of "recent code needed" keeps the dialog open and asks for the code (no address is shown)', async () => {
    mockStaffApi(
      route('admin', [wallet()], {
        'GET /api/admin/auth/session': { body: staffSession('admin') }, // no fresh code yet
        [`POST ${REVEAL}`]: {
          status: 403,
          body: { error: { code: 'recent_auth_required', message: 'Enter a new authenticator code to continue.' } },
        },
      }),
    );
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Show the address of Main wallet' }));
    const ask = await screen.findByRole('dialog', { name: 'Show the wallet address' });
    expect(within(ask).getByLabelText(/authenticator/i)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Wallet address of Main wallet' })).not.toBeInTheDocument();
  });
});

describe('on the payout wallets page', () => {
  it('the approved tab has the button, and the review queue does not (those wallets are not approved yet)', async () => {
    mockStaffApi({
      'GET /api/admin/auth/session': { body: staffSession('reviewer', { stepUpUntil: inFuture() }) },
      'GET /api/admin/payout-accounts': (url) => ({
        body: {
          data:
            url.searchParams.get('status') === 'approved'
              ? [wallet()]
              : [wallet({ id: 'bank_2', status: 'in_review', name: 'Queued wallet' })],
          nextCursor: null,
        },
      }),
    });
    renderApp('/admin/payout-accounts');
    await screen.findByText('Queued wallet');
    expect(screen.queryByRole('button', { name: /Show the address/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Approved' }));
    expect(await screen.findByRole('button', { name: 'Show the address of Main wallet' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(ADDRESS);
  });
});
