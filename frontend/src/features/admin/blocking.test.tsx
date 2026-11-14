import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/helpers';
import { inFuture, merchant, mockStaffApi, ok, page, payoutAccount, staffSession, type Routes } from '../../test/admin';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

const ID = 'acct_merchant_0000001';
const as = (role: Parameters<typeof staffSession>[0], over: Parameters<typeof staffSession>[1] = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession(role, over) },
});
const detail = (over: Record<string, unknown> = {}) => ({
  ...merchant(),
  kycSubmittedAt: '2026-04-01T09:00:00.000Z',
  kycReviewedAt: '2026-04-02T09:00:00.000Z',
  kycRejectionReason: null,
  blockedBy: null,
  blockReason: null,
  users: [merchant().owner],
  payoutAccounts: [payoutAccount()],
  live: [],
  recentPayments: [],
  recentActivity: [],
  ...over,
});
const blockedDetail = detail({
  blockedAt: '2026-05-01T12:00:00.000Z',
  blockedBy: 'Rita Reviewer',
  blockReason: 'Chargeback ratio far above the limit.',
});
const route = (d: object, role: Parameters<typeof staffSession>[0], extra: Routes = {}, session = {}) => ({
  ...as(role, { stepUpUntil: inFuture(), ...session }),
  [`GET /api/admin/merchants/${ID}`]: { body: d },
  ...extra,
});

describe('account status of a merchant', () => {
  it('shows Active, with a Block button for a reviewer', async () => {
    mockStaffApi(route(detail(), 'reviewer'));
    renderApp(`/admin/merchants/${ID}`);
    const card = await screen.findByRole('region', { name: 'Account status' });
    expect(within(card).getByText('Active')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Block account' })).toBeInTheDocument();
    expect(within(card).queryByText('Internal note')).not.toBeInTheDocument();
  });

  it('shows who, since when and the internal note when blocked, with an Unblock button; the header carries a Blocked badge', async () => {
    mockStaffApi(route(blockedDetail, 'admin'));
    renderApp(`/admin/merchants/${ID}`);
    const card = await screen.findByRole('region', { name: 'Account status' });
    expect(within(card).getByText('Blocked')).toBeInTheDocument();
    expect(within(card).getByText('Rita Reviewer')).toBeInTheDocument();
    expect(within(card).getByText('Chargeback ratio far above the limit.')).toBeInTheDocument();
    expect(within(card).getByText(/only visible to the team/i)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Unblock account' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Block account' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Blocked').length).toBeGreaterThanOrEqual(2); // card + page header
  });

  it('support can look but sees no buttons (the server would refuse them anyway)', async () => {
    mockStaffApi(route(blockedDetail, 'support'));
    renderApp(`/admin/merchants/${ID}`);
    const card = await screen.findByRole('region', { name: 'Account status' });
    expect(within(card).getByText('Blocked')).toBeInTheDocument();
    expect(within(card).queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('blocking', () => {
  it('needs a note: nothing is sent until one is written, then the note travels with the right CSRF token', async () => {
    const m = mockStaffApi(
      route(detail(), 'reviewer', {
        [`POST /api/admin/merchants/${ID}/block`]: {
          body: { accountId: ID, blocked: true, blockedAt: '2026-05-01T12:00:00.000Z', blockedBy: 'Sam Reviewer', blockReason: 'x' },
        },
      }),
    );
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Block account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Block this account?' });
    expect(within(dialog).getByText(/not told the reason/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/e-mailed/i)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Block account' }));
    expect(await within(dialog).findByText('Write why the account is being blocked')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/block'))).toBe(false);

    await userEvent.type(within(dialog).getByLabelText('Internal note'), 'Chargeback ratio far above the limit.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Block account' }));
    await waitFor(() => expect(m.calls.some((c) => c.url.endsWith('/block'))).toBe(true));
    const call = m.calls.find((c) => c.url.endsWith('/block'))!;
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({ reason: 'Chargeback ratio far above the limit.' });
    expect(call.headers['x-csrf-token']).toBe('staff-csrf-1');
    expect(await screen.findByText('Account blocked')).toBeInTheDocument();
  });

  it('asks for a fresh authenticator code first when the window is closed, and sends nothing before it was accepted', async () => {
    let stepped = false;
    const m = mockStaffApi(
      route(
        detail(),
        'reviewer',
        {
          'GET /api/admin/auth/session': () => ({ body: staffSession('reviewer', { stepUpUntil: stepped ? inFuture() : null }) }),
          'POST /api/admin/auth/reauth': () => {
            stepped = true;
            return ok;
          },
          [`POST /api/admin/merchants/${ID}/block`]: {
            body: { accountId: ID, blocked: true, blockedAt: '2026-05-01T12:00:00.000Z', blockedBy: 'Sam', blockReason: 'x' },
          },
        },
        { stepUpUntil: null },
      ),
    );
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Block account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Block this account?' });
    await userEvent.type(within(dialog).getByLabelText('Internal note'), 'Suspected fraud.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Block account' }));
    expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/block'))).toBe(false);

    await userEvent.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Block account' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const urls = m.calls.map((c) => `${c.method} ${c.url}`);
    expect(urls.indexOf('POST /api/admin/auth/reauth')).toBeLessThan(urls.indexOf(`POST /api/admin/merchants/${ID}/block`));
  });

  it('does not send twice when the button is pressed twice', async () => {
    const m = mockStaffApi(
      route(detail(), 'reviewer', {
        [`POST /api/admin/merchants/${ID}/block`]: {
          body: { accountId: ID, blocked: true, blockedAt: '2026-05-01T12:00:00.000Z', blockedBy: 'Sam', blockReason: 'x' },
        },
      }),
    );
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Block account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Block this account?' });
    await userEvent.type(within(dialog).getByLabelText('Internal note'), 'Suspected fraud.');
    const submit = within(dialog).getByRole('button', { name: 'Block account' });
    await userEvent.dblClick(submit);
    await waitFor(() => expect(m.calls.filter((c) => c.url.endsWith('/block'))).toHaveLength(1));
  });

  it('unblocking asks for confirmation and needs no note', async () => {
    const m = mockStaffApi(
      route(blockedDetail, 'admin', {
        [`POST /api/admin/merchants/${ID}/unblock`]: {
          body: { accountId: ID, blocked: false, blockedAt: null, blockedBy: null, blockReason: null },
        },
      }),
    );
    renderApp(`/admin/merchants/${ID}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Unblock account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Unblock this account?' });
    expect(within(dialog).queryByLabelText('Internal note')).not.toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/unblock'))).toBe(false); // nothing happens until it is confirmed
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unblock account' }));
    await waitFor(() => expect(m.calls.some((c) => c.url.endsWith('/unblock'))).toBe(true));
    expect(await screen.findByText('Account unblocked')).toBeInTheDocument();
  });
});

describe('the merchants list', () => {
  it('marks blocked accounts and filters by account status', async () => {
    const m = mockStaffApi({
      ...as('support'),
      'GET /api/admin/merchants': (url) =>
        url.searchParams.get('blocked') === 'true'
          ? page([merchant({ blockedAt: '2026-05-01T12:00:00.000Z' })])
          : page([
              merchant({ blockedAt: '2026-05-01T12:00:00.000Z' }),
              merchant({
                accountId: 'acct_merchant_0000002',
                owner: { ...merchant().owner, name: 'Alan Turing', email: 'alan@acme.test' },
              }),
            ]),
    });
    renderApp('/admin/merchants');
    expect(await screen.findByText('alan@acme.test')).toBeInTheDocument();
    expect(screen.getAllByText('Blocked')).toHaveLength(1); // only Grace is blocked

    await userEvent.selectOptions(screen.getByLabelText('Account status'), 'blocked');
    await waitFor(() => expect(screen.queryByText('alan@acme.test')).not.toBeInTheDocument());
    const last = [...m.calls].reverse().find((c) => c.url.startsWith('/api/admin/merchants'))!;
    expect(new URL(last.url, 'http://x').searchParams.get('blocked')).toBe('true');
  });
});
