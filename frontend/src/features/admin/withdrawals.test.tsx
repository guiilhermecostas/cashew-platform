import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/helpers';
import {
  apiError,
  inFuture,
  merchant,
  merchantPayoutTerms,
  mockStaffApi,
  ok,
  page,
  payoutSettings,
  staffSession,
  withdrawal,
  type Routes,
} from '../../test/admin';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

const as = (role: Parameters<typeof staffSession>[0], over: Parameters<typeof staffSession>[1] = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession(role, over) },
});
const query = (calls: Array<{ url: string }>, path: string) => {
  const last = [...calls].reverse().find((c) => c.url.startsWith(path));
  return last ? Object.fromEntries(new URL(last.url, 'http://x').searchParams) : null;
};
const FULL_ADDRESS = 'TXyz12abcdefghijklmnopqrstuv9aBc';
const TX = 'ab'.repeat(32); // a valid Tron transaction hash (64 hex characters)
const ID = 'po_0000000000000001';
const LABEL = 'Tron (TRC20) · TXyz12…9aBc';

describe('withdrawal desk', () => {
  const list = (items: object[]): Routes => ({ 'GET /api/admin/withdrawals': page(items) });

  it('lists what must be sent: the USDT amount, the fee, the masked destination and never the full address', async () => {
    const m = mockStaffApi({ ...as('reviewer'), ...list([withdrawal()]) });
    renderApp('/admin/withdrawals');
    expect(await screen.findByText('95.00 USDT')).toBeInTheDocument();
    expect(screen.getByText(/\$100\.00 − fee \$5\.00/)).toBeInTheDocument();
    expect(screen.getByText(LABEL)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open merchant Grace Hopper' })).toHaveAttribute(
      'href',
      '/admin/merchants/acct_merchant_0000001',
    );
    expect(query(m.calls, '/api/admin/withdrawals')).toMatchObject({ status: 'pending' });
    expect(document.body.textContent).not.toContain(FULL_ADDRESS);
    await userEvent.click(screen.getByRole('tab', { name: 'Paid' }));
    await waitFor(() => expect(query(m.calls, '/api/admin/withdrawals')).toMatchObject({ status: 'paid' }));
  });

  it('a EUR withdrawal shows the frozen rate it was converted at', async () => {
    mockStaffApi({
      ...as('reviewer'),
      ...list([withdrawal({ currency: 'EUR', amount: 10_000, grossUsd: 10_850, usdtAmount: 10_350, exchangeRate: '1.0850' })]),
    });
    renderApp('/admin/withdrawals');
    expect(await screen.findByText('103.50 USDT')).toBeInTheDocument();
    expect(screen.getByText(/€100\.00 at 1\.0850 − fee \$5\.00/)).toBeInTheDocument();
  });

  it('shows the transaction hash, who paid it and the reason of a failed one', async () => {
    mockStaffApi({
      ...as('reviewer'),
      ...list([
        withdrawal({ status: 'paid', txHash: TX, processedBy: 'Sam Reviewer', processedAt: '2026-04-04T10:00:00.000Z' }),
        withdrawal({ id: 'po_0000000000000002', status: 'failed', failureReason: 'Wrong network.' }),
      ]),
    });
    renderApp('/admin/withdrawals');
    expect(await screen.findByText(TX)).toBeInTheDocument();
    expect(screen.getByText(/Sam Reviewer ·/)).toBeInTheDocument();
    expect(screen.getByText('Wrong network.')).toBeInTheDocument();
    // decided rows have no action buttons
    expect(screen.queryByRole('button', { name: /Mark .* as paid/ })).not.toBeInTheDocument();
  });

  it('is empty and tells so', async () => {
    mockStaffApi({ ...as('reviewer'), ...list([]) });
    renderApp('/admin/withdrawals');
    expect(await screen.findByText('Nothing is waiting')).toBeInTheDocument();
  });

  it('support can read but not process', async () => {
    mockStaffApi({ ...as('support'), ...list([withdrawal()]) });
    renderApp('/admin/withdrawals');
    await screen.findByText('95.00 USDT');
    for (const name of [/Start /, /Show the address/, /as paid/, /as failed/])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('start: a fresh authenticator code first, then the decision', async () => {
    let stepped = false;
    const m = mockStaffApi({
      ...list([withdrawal()]),
      'GET /api/admin/auth/session': () => ({ body: staffSession('reviewer', { stepUpUntil: stepped ? inFuture() : null }) }),
      'POST /api/admin/auth/reauth': () => {
        stepped = true;
        return ok;
      },
      [`POST /api/admin/withdrawals/${ID}/start`]: { body: withdrawal({ status: 'in_transit' }) },
    });
    renderApp('/admin/withdrawals');
    await userEvent.click(await screen.findByRole('button', { name: `Start ${ID}` }));
    const dialog = await screen.findByRole('dialog', { name: 'Start this withdrawal?' });
    expect(within(dialog).getByText(/95\.00 USDT on Tron \(TRC20\)/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start withdrawal' }));
    await waitFor(() => expect(m.calls.some((c) => c.url === `/api/admin/withdrawals/${ID}/start`)).toBe(true));
    expect(await screen.findByText('Withdrawal started')).toBeInTheDocument();
  });

  it('shows the full address only in its own dialog, after a decision, and forgets it when closed', async () => {
    const m = mockStaffApi({
      ...as('reviewer', { stepUpUntil: inFuture() }),
      ...list([withdrawal({ status: 'in_transit' })]),
      [`POST /api/admin/withdrawals/${ID}/address`]: { body: { network: 'tron', address: FULL_ADDRESS } },
    });
    renderApp('/admin/withdrawals');
    await userEvent.click(await screen.findByRole('button', { name: `Show the address of ${ID}` }));
    const ask = await screen.findByRole('dialog', { name: 'Show the wallet address' });
    expect(document.body.textContent).not.toContain(FULL_ADDRESS);
    await userEvent.click(within(ask).getByRole('button', { name: 'Show address' }));
    const reveal = await screen.findByRole('dialog', { name: 'Send the USDT to this address' });
    expect(await within(reveal).findByText(FULL_ADDRESS)).toBeInTheDocument();
    expect(within(reveal).getByText(/A transfer on another network cannot be recovered/)).toBeInTheDocument();
    expect(m.calls.filter((c) => c.url === `/api/admin/withdrawals/${ID}/address`)).toHaveLength(1);
    expect(m.calls.find((c) => c.url === `/api/admin/withdrawals/${ID}/address`)!.method).toBe('POST'); // an action, never a GET
    await userEvent.click(within(reveal).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(document.body.textContent).not.toContain(FULL_ADDRESS));
  });

  it('mark paid: checks the transaction hash for the network before sending anything', async () => {
    const m = mockStaffApi({
      ...as('reviewer', { stepUpUntil: inFuture() }),
      ...list([withdrawal({ status: 'in_transit' })]),
      [`POST /api/admin/withdrawals/${ID}/paid`]: { body: withdrawal({ status: 'paid', txHash: TX }) },
    });
    renderApp('/admin/withdrawals');
    await userEvent.click(await screen.findByRole('button', { name: `Mark ${ID} as paid` }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark this withdrawal as paid' });
    await userEvent.type(within(dialog).getByLabelText(/Transaction hash/), '0x1234');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as paid' }));
    expect(await within(dialog).findByText(/Not a valid Tron transaction hash/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.url.endsWith('/paid'))).toBe(false);
    await userEvent.clear(within(dialog).getByLabelText(/Transaction hash/));
    await userEvent.type(within(dialog).getByLabelText(/Transaction hash/), TX);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as paid' }));
    await waitFor(() => expect(m.calls.find((c) => c.url.endsWith('/paid'))?.body).toEqual({ txHash: TX }));
    expect(await screen.findByText('Withdrawal marked as paid')).toBeInTheDocument();
  });

  it('mark failed: needs a reason the merchant can read', async () => {
    const m = mockStaffApi({
      ...as('reviewer', { stepUpUntil: inFuture() }),
      ...list([withdrawal()]),
      [`POST /api/admin/withdrawals/${ID}/failed`]: { body: withdrawal({ status: 'failed' }) },
    });
    renderApp('/admin/withdrawals');
    await userEvent.click(await screen.findByRole('button', { name: `Mark ${ID} as failed` }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark this withdrawal as failed?' });
    expect(within(dialog).getByText(/fee included, goes back to the merchant's balance/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as failed' }));
    expect(await within(dialog).findByText('Tell the merchant why it could not be sent')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'The wallet does not accept USDT.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark as failed' }));
    await waitFor(() =>
      expect(m.calls.find((c) => c.url.endsWith('/failed'))?.body).toEqual({ reason: 'The wallet does not accept USDT.' }),
    );
  });

  it('a withdrawal the merchant canceled meanwhile shows the server message and nothing breaks', async () => {
    mockStaffApi({
      ...as('reviewer', { stepUpUntil: inFuture() }),
      ...list([withdrawal()]),
      [`POST /api/admin/withdrawals/${ID}/start`]: apiError(409, 'conflict', 'This withdrawal can no longer be started.'),
    });
    renderApp('/admin/withdrawals');
    await userEvent.click(await screen.findByRole('button', { name: `Start ${ID}` }));
    const dialog = await screen.findByRole('dialog', { name: 'Start this withdrawal?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start withdrawal' }));
    expect(await within(dialog).findByText('This withdrawal can no longer be started.')).toBeInTheDocument();
  });
});

describe('payout settings', () => {
  const routes = (over: Routes = {}): Routes => ({ 'GET /api/admin/payout-settings': { body: payoutSettings() }, ...over });

  it('shows the platform terms in the units people type', async () => {
    mockStaffApi({ ...as('admin'), ...routes() });
    renderApp('/admin/payout-settings');
    expect(await screen.findByLabelText('Fee per withdrawal (USD)')).toHaveValue('5.00');
    expect(screen.getByLabelText('Minimum, USD balances')).toHaveValue('100.00');
    expect(screen.getByLabelText('Minimum, EUR balances')).toHaveValue('100.00');
    expect(screen.getByLabelText('US dollars per 1 euro')).toHaveValue('1.0850');
    expect(screen.getByLabelText('One withdrawal (USD)')).toHaveValue('50000.00');
    expect(screen.getByLabelText('New wallet (hours)')).toHaveValue('24');
    expect(screen.queryByText('EUR balances cannot be withdrawn yet')).not.toBeInTheDocument();
  });

  it('warns while no EUR rate is set', async () => {
    mockStaffApi({
      ...as('admin'),
      ...routes({ 'GET /api/admin/payout-settings': { body: payoutSettings({ eurUsdRatePpm: null, rateUpdatedAt: null }) } }),
    });
    renderApp('/admin/payout-settings');
    expect(await screen.findByText('EUR balances cannot be withdrawn yet')).toBeInTheDocument();
    expect(screen.getByLabelText('US dollars per 1 euro')).toHaveValue('');
  });

  it('checks what was typed first, then saves integers after a fresh code', async () => {
    const m = mockStaffApi({
      ...as('admin', { stepUpUntil: inFuture() }),
      ...routes({
        'PUT /api/admin/payout-settings': (_u, body) => ({
          body: payoutSettings({ ...(body as object), updatedAt: '2026-04-06T08:00:00.000Z' }),
        }),
      }),
    });
    renderApp('/admin/payout-settings');
    const min = await screen.findByLabelText('Minimum, USD balances');
    await userEvent.clear(min);
    await userEvent.type(min, '12.345');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText(/The USD minimum: use numbers only/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'PUT')).toBe(false);

    await userEvent.clear(min);
    await userEvent.type(min, '150');
    const fee = screen.getByLabelText('Fee per withdrawal (USD)');
    await userEvent.clear(fee);
    await userEvent.type(fee, '4.50');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save the payout settings?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(m.calls.find((c) => c.method === 'PUT')).toBeDefined());
    expect(m.calls.find((c) => c.method === 'PUT')!.body).toEqual({
      feeUsd: 450,
      minUsd: 15_000,
      minEur: 10_000,
      minBrl: 10_000,
      maxWithdrawalUsd: 5_000_000,
      maxDailyUsd: 10_000_000,
      walletCooloffHours: 24,
      securityPauseHours: 24,
    });
    expect(await screen.findByText('Payout settings saved')).toBeInTheDocument();
  });

  it('sends the EUR rate only when it changed, as an integer number of millionths', async () => {
    const m = mockStaffApi({
      ...as('admin', { stepUpUntil: inFuture() }),
      ...routes({ 'PUT /api/admin/payout-settings': (_u, body) => ({ body: payoutSettings({ ...(body as object) }) }) }),
    });
    renderApp('/admin/payout-settings');
    const rate = await screen.findByLabelText('US dollars per 1 euro');
    await userEvent.clear(rate);
    await userEvent.type(rate, '1.0920');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save the payout settings?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(m.calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ eurUsdRatePpm: 1_092_000 }));
  });

  it('sends the BRL rate only when it changed, with its own bounds and its own message', async () => {
    const m = mockStaffApi({
      ...as('admin', { stepUpUntil: inFuture() }),
      ...routes({ 'PUT /api/admin/payout-settings': (_u, body) => ({ body: payoutSettings({ ...(body as object) }) }) }),
    });
    renderApp('/admin/payout-settings');
    const rate = await screen.findByLabelText('US dollars per 1 real');
    await userEvent.clear(rate);
    await userEvent.type(rate, '0.2100');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save the payout settings?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(m.calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ brlUsdRatePpm: 210_000 }));
    expect(m.calls.find((c) => c.method === 'PUT')?.body).not.toHaveProperty('eurUsdRatePpm'); // the euro rate did not change
  });

  it('refuses a BRL rate outside its range (a real is worth far less than a dollar: 0.01 to 10)', async () => {
    const m = mockStaffApi({ ...as('admin'), ...routes() });
    renderApp('/admin/payout-settings');
    const rate = await screen.findByLabelText('US dollars per 1 real');
    await userEvent.clear(rate);
    await userEvent.type(rate, '0.005');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText(/Enter the rate as USD per 1 BRL/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('warns that BRL balances cannot be withdrawn until a rate is set', async () => {
    mockStaffApi({ ...as('admin'), ...routes({ 'GET /api/admin/payout-settings': { body: payoutSettings({ brlUsdRatePpm: null }) } }) });
    renderApp('/admin/payout-settings');
    expect(await screen.findByText('BRL balances cannot be withdrawn yet')).toBeInTheDocument();
  });

  it('refuses a rate outside the sane range', async () => {
    const m = mockStaffApi({ ...as('admin'), ...routes() });
    renderApp('/admin/payout-settings');
    const rate = await screen.findByLabelText('US dollars per 1 euro');
    await userEvent.clear(rate);
    await userEvent.type(rate, '99');
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText(/Enter the rate as USD per 1 EUR/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('a reviewer can read it but cannot change it', async () => {
    mockStaffApi({ ...as('reviewer'), ...routes() });
    renderApp('/admin/payout-settings');
    expect(await screen.findByLabelText('Fee per withdrawal (USD)')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument();
  });
});

describe('merchant withdrawal terms', () => {
  const detailRoutes = (terms: unknown = merchantPayoutTerms(), role: Parameters<typeof staffSession>[0] = 'admin'): Routes => ({
    ...as(role, { stepUpUntil: inFuture() }),
    'GET /api/admin/merchants/acct_merchant_0000001': {
      body: {
        ...merchant(),
        kycSubmittedAt: '2026-04-01T09:00:00.000Z',
        kycReviewedAt: '2026-04-02T09:00:00.000Z',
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
    'GET /api/admin/merchants/acct_merchant_0000001/fees': { body: { accountId: 'acct_merchant_0000001', rules: [], schedule: [] } },
    'GET /api/admin/merchants/acct_merchant_0000001/payout-terms': { body: terms },
  });

  it('shows the platform values until the merchant has its own', async () => {
    mockStaffApi(detailRoutes(merchantPayoutTerms({ fee: { overrideUsd: 300, defaultUsd: 500, effectiveUsd: 300 } })));
    renderApp('/admin/merchants/acct_merchant_0000001');
    const card = (await screen.findByRole('heading', { name: 'Withdrawal terms' })).closest('section, div.card, article') as HTMLElement;
    expect(await within(card).findByText('$3.00')).toBeInTheDocument();
    expect(within(card).getByText('Custom')).toBeInTheDocument();
    expect(within(card).getAllByText('Platform')).toHaveLength(2);
  });

  it('saves an own fee and leaves the empty fields on the platform value (null)', async () => {
    const m = mockStaffApi({
      ...detailRoutes(),
      'PUT /api/admin/merchants/acct_merchant_0000001/payout-terms': (_u, body) => ({
        body: merchantPayoutTerms({ fee: { overrideUsd: (body as { feeUsd: number }).feeUsd, defaultUsd: 500, effectiveUsd: 250 } }),
      }),
    });
    renderApp('/admin/merchants/acct_merchant_0000001');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change this merchant’s withdrawal terms' });
    await userEvent.type(within(dialog).getByLabelText('Fee per withdrawal (USD)'), '2.50');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save terms' }));
    await waitFor(() => expect(m.calls.find((c) => c.method === 'PUT')).toBeDefined());
    expect(m.calls.find((c) => c.method === 'PUT')!.body).toEqual({ feeUsd: 250, maxWithdrawalUsd: null, maxDailyUsd: null });
    expect(await screen.findByText('Withdrawal terms saved')).toBeInTheDocument();
  });

  it('refuses a fee above the allowed maximum before sending', async () => {
    const m = mockStaffApi(detailRoutes());
    renderApp('/admin/merchants/acct_merchant_0000001');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change this merchant’s withdrawal terms' });
    await userEvent.type(within(dialog).getByLabelText('Fee per withdrawal (USD)'), '5000');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save terms' }));
    expect(await within(dialog).findByText(/The fee: between 0\.00 and 1000\.00/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('a reviewer can read the terms but has no Edit button', async () => {
    mockStaffApi(detailRoutes(merchantPayoutTerms(), 'reviewer'));
    renderApp('/admin/merchants/acct_merchant_0000001');
    await screen.findByRole('heading', { name: 'Withdrawal terms' });
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });
});
