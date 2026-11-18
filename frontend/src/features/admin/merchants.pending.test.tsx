import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, renderAppIn } from '../../test/helpers';
import { inFuture, merchant, mockStaffApi, page, staffSession } from '../../test/admin';

vi.setConfig({ testTimeout: 150000 });
configure({ asyncUtilTimeout: 60000 });
afterEach(() => vi.unstubAllGlobals());

const ACCOUNT = 'acct_merchant_0000001';
const as = (role: Parameters<typeof staffSession>[0]) => ({
  'GET /api/admin/auth/session': { body: staffSession(role, { stepUpUntil: inFuture() }) },
});
const owner = (name: string, email: string) => ({ ...merchant().owner, name, email });
const row = (n: number, name: string, pending: { face: string | null; mfa: boolean }) =>
  merchant({
    accountId: `acct_merchant_000000${n}`,
    country: 'BR',
    kycStatus: 'pending_review',
    owner: owner(name, `${name.split(' ')[0]!.toLowerCase()}@acme.test`),
    pending,
  });
const ROWS = [
  row(1, 'Ada Waiting', { face: 'sent', mfa: true }),
  row(2, 'Bob Opened', { face: 'opened', mfa: false }),
  row(3, 'Cleo Expired', { face: 'expired', mfa: false }),
  row(4, 'Dan Unsent', { face: 'not_sent', mfa: true }),
  row(5, 'Eve Finished', { face: null, mfa: false }),
];
const query = (calls: Array<{ url: string }>) => {
  const last = [...calls].reverse().find((c) => c.url.startsWith('/api/admin/merchants'));
  return last ? Object.fromEntries(new URL(last.url, 'http://x').searchParams) : null;
};
const rowOf = (name: string) => screen.getByText(name).closest('tr')!;

describe('Staff console › Merchants: what is pending', () => {
  it('shows a compact Pending column: one small text badge per pending item, nothing when nothing is pending', async () => {
    mockStaffApi({ ...as('support'), 'GET /api/admin/merchants': page(ROWS) });
    renderApp('/admin/merchants');
    expect(await screen.findByText('Ada Waiting')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Pending' })).toBeInTheDocument();
    const ada = within(rowOf('Ada Waiting'));
    expect(ada.getByText('Face: waiting')).toBeInTheDocument();
    expect(ada.getByText('2FA')).toBeInTheDocument();
    expect(within(rowOf('Bob Opened')).getByText('Face: link opened')).toBeInTheDocument();
    expect(within(rowOf('Bob Opened')).queryByText('2FA')).not.toBeInTheDocument();
    expect(within(rowOf('Cleo Expired')).getByText('Face: link expired')).toBeInTheDocument();
    expect(within(rowOf('Dan Unsent')).getByText('Face: e-mail not sent')).toBeInTheDocument();
    expect(within(rowOf('Dan Unsent')).getByText('2FA')).toBeInTheDocument();
    const eve = within(rowOf('Eve Finished'));
    expect(eve.queryByText(/^Face:/)).not.toBeInTheDocument();
    expect(eve.queryByText('2FA')).not.toBeInTheDocument();
    // the owner's e-mail (to chase them) is in the row
    expect(eve.getByText('eve@acme.test')).toBeInTheDocument();
  });

  it('the Pending filter sends `pending` with the other filters, starts over from the first page and is cleared by "All merchants"', async () => {
    const m = mockStaffApi({
      ...as('support'),
      'GET /api/admin/merchants': (url) => (url.searchParams.get('cursor') ? page([]) : page(ROWS, 'next-1')),
    });
    renderApp('/admin/merchants');
    expect(await screen.findByText('Ada Waiting')).toBeInTheDocument();
    expect(query(m.calls)).not.toHaveProperty('pending');
    const select = screen.getByLabelText('Pending');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All merchants', 'Pending face verification', 'Pending 2FA', 'Pending face or 2FA']);

    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(query(m.calls)?.cursor).toBe('next-1'));
    await userEvent.selectOptions(select, 'face');
    await waitFor(() => expect(query(m.calls)).toMatchObject({ pending: 'face' }));
    expect(query(m.calls)?.cursor).toBeUndefined();
    await userEvent.selectOptions(select, 'mfa');
    await waitFor(() => expect(query(m.calls)).toMatchObject({ pending: 'mfa' }));
    await userEvent.selectOptions(select, 'any');
    await userEvent.selectOptions(screen.getByLabelText('Verification status'), 'pending_review');
    await waitFor(() => expect(query(m.calls)).toMatchObject({ pending: 'any', kycStatus: 'pending_review' }));
    await userEvent.selectOptions(select, '');
    await waitFor(() => expect(query(m.calls)).not.toHaveProperty('pending'));
    expect(query(m.calls)).toMatchObject({ kycStatus: 'pending_review' });
  });

  it('with a filter on and no match, the empty state says the filters match nothing', async () => {
    mockStaffApi({
      ...as('support'),
      'GET /api/admin/merchants': (url) => page(url.searchParams.get('pending') ? [] : ROWS),
    });
    renderApp('/admin/merchants');
    expect(await screen.findByText('Ada Waiting')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Pending'), 'face');
    expect(await screen.findByText('No merchants match your filters')).toBeInTheDocument();
  });

  it('the merchant page shows the same badges in its header, and none when nothing is pending', async () => {
    const detail = (pending: { face: string | null; mfa: boolean }) => ({
      ...merchant({ kycStatus: 'pending_review', country: 'BR', pending }),
      kycSubmittedAt: '2026-04-01T09:00:00.000Z',
      kycReviewedAt: null,
      kycRejectionReason: null,
      blockedBy: null,
      blockReason: null,
      users: [merchant().owner],
      payoutAccounts: [],
      live: [],
      recentPayments: [],
      recentActivity: [],
    });
    mockStaffApi({ ...as('admin'), [`GET /api/admin/merchants/${ACCOUNT}`]: { body: detail({ face: 'expired', mfa: true }) } });
    renderApp(`/admin/merchants/${ACCOUNT}`);
    expect(await screen.findByRole('heading', { name: 'Grace Hopper' })).toBeInTheDocument();
    expect(screen.getByText('Face: link expired')).toBeInTheDocument();
    expect(screen.getByText('2FA')).toBeInTheDocument();
  });

  it('the merchant page shows no badge for an account with nothing pending', async () => {
    mockStaffApi({
      ...as('admin'),
      [`GET /api/admin/merchants/${ACCOUNT}`]: {
        body: {
          ...merchant(),
          kycSubmittedAt: null,
          kycReviewedAt: null,
          kycRejectionReason: null,
          blockedBy: null,
          blockReason: null,
          users: [merchant().owner],
          payoutAccounts: [],
          live: [],
          recentPayments: [],
          recentActivity: [],
        },
      },
    });
    renderApp(`/admin/merchants/${ACCOUNT}`);
    expect(await screen.findByRole('heading', { name: 'Grace Hopper' })).toBeInTheDocument();
    expect(screen.queryByText(/^Face:/)).not.toBeInTheDocument();
    expect(screen.queryByText('2FA')).not.toBeInTheDocument();
  });
});

describe('Staff console › Merchants: what is pending, in Portuguese', () => {
  it('the filter, the column and the badges are Portuguese; names, e-mails and API values are untouched', async () => {
    const m = mockStaffApi({ ...as('support'), 'GET /api/admin/merchants': page(ROWS) });
    await renderAppIn('/admin/merchants', 'pt-BR');
    expect(await screen.findByText('Ada Waiting')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Pendente' })).toBeInTheDocument();
    expect(within(rowOf('Ada Waiting')).getByText('Facial: aguardando')).toBeInTheDocument();
    expect(within(rowOf('Ada Waiting')).getByText('2FA')).toBeInTheDocument();
    expect(within(rowOf('Bob Opened')).getByText('Facial: link aberto')).toBeInTheDocument();
    expect(within(rowOf('Cleo Expired')).getByText('Facial: link expirado')).toBeInTheDocument();
    expect(within(rowOf('Dan Unsent')).getByText('Facial: e-mail não enviado')).toBeInTheDocument();
    expect(screen.getByText('bob@acme.test')).toBeInTheDocument();
    const select = screen.getByLabelText('Pendente');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Todos os lojistas', 'Verificação facial pendente', '2FA pendente', 'Verificação facial ou 2FA pendente']);
    for (const english of ['Face: waiting', 'Face: link opened', 'Face: link expired', 'Face: e-mail not sent'])
      expect(screen.queryByText(english)).toBeNull();
    await userEvent.selectOptions(select, 'mfa');
    await waitFor(() => expect(query(m.calls)).toMatchObject({ pending: 'mfa' })); // the API value is not translated
  });
});
