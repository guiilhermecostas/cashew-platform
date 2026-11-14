import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/helpers';
import {
  EUR_DEFAULT,
  apiError,
  customRule,
  feeDefaults,
  feeRate,
  feeRule,
  inFuture,
  merchant,
  merchantFees,
  mockStaffApi,
  ok,
  preview,
  staffSession,
  type Routes,
} from '../../test/admin';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });
afterEach(() => vi.unstubAllGlobals());

type Role = Parameters<typeof staffSession>[0];
const as = (role: Role, over: Parameters<typeof staffSession>[1] = {}) => ({
  'GET /api/admin/auth/session': { body: staffSession(role, over) },
});
const lastQuery = (calls: Array<{ url: string }>, path: string) => {
  const c = [...calls].reverse().find((x) => x.url.startsWith(path));
  return c ? Object.fromEntries(new URL(c.url, 'http://x').searchParams) : null;
};
const stepped = { stepUpUntil: inFuture() };

describe('Fees page (platform defaults)', () => {
  const defaults = (extra: Routes = {}, role: Role = 'admin', session = stepped): Routes => ({
    ...as(role, session),
    'GET /api/admin/fees/defaults': { body: feeDefaults() },
    'GET /api/admin/fees/preview': { body: preview({ fee: 320, net: 9_680, percentBps: 290, fixedAmount: 30, source: 'default' }) },
    ...extra,
  });

  it('shows the platform rates and the schedule they produce; the catch-all rates can be changed but not removed', async () => {
    mockStaffApi(defaults());
    renderApp('/admin/fees');
    expect(await screen.findByRole('heading', { name: 'Fees' })).toBeInTheDocument();
    const rules = screen.getByRole('table', { name: 'Platform default rates' });
    expect(await within(rules).findByText('2.9 % + $0.30')).toBeInTheDocument();
    expect(within(rules).getByText('1.5 % + €0.25')).toBeInTheDocument();
    expect(within(rules).getAllByText('Any method')).toHaveLength(2);
    expect(within(rules).getAllByText('System')).toHaveLength(2);
    expect(within(rules).getAllByRole('button', { name: /^Change the rate for/ })).toHaveLength(2);
    expect(within(rules).queryByRole('button', { name: /^Remove the rate for/ })).not.toBeInTheDocument();
    const schedule = screen.getByRole('table', { name: /Rates that apply to a single payment/ });
    expect(within(schedule).getAllByText('Default').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Add a rate' })).toBeInTheDocument();
  });

  it('is in the navigation for every role, and opens for support and reviewers read-only', async () => {
    for (const role of ['support', 'reviewer'] as const) {
      mockStaffApi(defaults({}, role));
      const { unmount } = renderApp('/admin/fees');
      expect(await screen.findByRole('heading', { name: 'Fees' })).toBeInTheDocument();
      expect(within(screen.getByRole('navigation', { name: 'Staff console' })).getByRole('link', { name: 'Fees' })).toHaveAttribute(
        'href',
        '/admin/fees',
      );
      expect(screen.getByRole('table', { name: 'Platform default rates' })).toBeInTheDocument();
      // nothing to change them with
      expect(screen.queryByRole('button', { name: 'Add a rate' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Change the rate for/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Remove the rate for/ })).not.toBeInTheDocument();
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('adds a rate: checks what was typed first, then sends integers (5 % + 1.00 → 500 / 100) with the CSRF token and refreshes', async () => {
    let rules = [feeRule(), EUR_DEFAULT];
    const m = mockStaffApi(
      defaults({
        'GET /api/admin/fees/defaults': () => ({ body: feeDefaults({ rules }) }),
        'PUT /api/admin/fees/rules': (_u, body) => {
          const b = body as Record<string, unknown>;
          rules = [...rules, feeRule({ id: 'fee_new_0000000001', ...b })];
          return { body: rules.at(-1) };
        },
      }),
    );
    renderApp('/admin/fees');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a rate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a rate' });
    expect(within(dialog).getByText(/Payments that were already processed keep the rate they were charged/)).toBeInTheDocument();

    // nonsense is refused before anything is sent
    await userEvent.type(within(dialog).getByLabelText('Percentage (%)'), '2.999');
    await userEvent.type(within(dialog).getByLabelText(/^Fixed amount/), 'one');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save rate' }));
    expect(await within(dialog).findByText('Use a number with at most two decimals, like 2.9')).toBeInTheDocument();
    expect(within(dialog).getByText('Use an amount with at most two decimals, like 0.30')).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'PUT')).toBe(false);

    await userEvent.clear(within(dialog).getByLabelText('Percentage (%)'));
    await userEvent.type(within(dialog).getByLabelText('Percentage (%)'), '5');
    await userEvent.clear(within(dialog).getByLabelText(/^Fixed amount/));
    await userEvent.type(within(dialog).getByLabelText(/^Fixed amount/), '1');
    await userEvent.selectOptions(within(dialog).getByLabelText('Payment method'), 'card');
    await userEvent.selectOptions(within(dialog).getByLabelText('Installments'), '3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save rate' }));

    await waitFor(() => expect(m.calls.some((c) => c.method === 'PUT')).toBe(true));
    const put = m.calls.find((c) => c.method === 'PUT')!;
    expect(put.url).toBe('/api/admin/fees/rules');
    expect(put.body).toEqual({ accountId: null, method: 'card', currency: 'USD', installments: 3, percentBps: 500, fixedAmount: 100 });
    expect(put.headers['x-csrf-token']).toBe('staff-csrf-1');
    expect(await screen.findByText('Rate saved')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await within(screen.getByRole('table', { name: 'Platform default rates' })).findByText('5 % + $1.00')).toBeInTheDocument();
  });

  it('changing a rate: the form opens with the rate, its key is locked, and saving sends the same key', async () => {
    const m = mockStaffApi(defaults({ 'PUT /api/admin/fees/rules': (_u, b) => ({ body: feeRule(b as Record<string, unknown>) }) }));
    renderApp('/admin/fees');
    const rules = await screen.findByRole('table', { name: 'Platform default rates' });
    const row = (await within(rules).findByText('1.5 % + €0.25')).closest('tr')!;
    await userEvent.click(within(row).getByRole('button', { name: /^Change the rate for/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Change this rate' });
    expect(within(dialog).getByLabelText('Percentage (%)')).toHaveValue('1.5');
    expect(within(dialog).getByLabelText(/^Fixed amount/)).toHaveValue('0.25');
    expect(within(dialog).getByLabelText('Payment method')).toBeDisabled();
    expect(within(dialog).getByLabelText('Currency')).toBeDisabled();
    expect(within(dialog).getByLabelText('Installments')).toBeDisabled();
    await userEvent.clear(within(dialog).getByLabelText('Percentage (%)'));
    await userEvent.type(within(dialog).getByLabelText('Percentage (%)'), '1,75');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save rate' }));
    await waitFor(() => expect(m.calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(m.calls.find((c) => c.method === 'PUT')!.body).toEqual({
      accountId: null,
      method: '*',
      currency: 'EUR',
      installments: 0,
      percentBps: 175,
      fixedAmount: 25,
    });
  });

  it('a saved rate needs a fresh authenticator code first when the step-up window is closed', async () => {
    let up = false;
    const m = mockStaffApi(
      defaults({
        'GET /api/admin/auth/session': () => ({ body: staffSession('admin', { stepUpUntil: up ? inFuture() : null }) }),
        'POST /api/admin/auth/reauth': () => {
          up = true;
          return ok;
        },
        'PUT /api/admin/fees/rules': (_u, b) => ({ body: feeRule(b as Record<string, unknown>) }),
      }),
    );
    renderApp('/admin/fees');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a rate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a rate' });
    await userEvent.type(within(dialog).getByLabelText('Percentage (%)'), '2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save rate' }));
    expect(await within(dialog).findByText('Enter the 6-digit code from your authenticator app')).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'PUT')).toBe(false);
    await userEvent.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save rate' }));
    await waitFor(() => expect(m.calls.some((c) => c.method === 'PUT')).toBe(true));
    const urls = m.calls.map((c) => `${c.method} ${c.url}`);
    expect(urls.indexOf('POST /api/admin/auth/reauth')).toBeLessThan(urls.indexOf('PUT /api/admin/fees/rules'));
  });

  it("shows the server's refusal and keeps the dialog (and what was typed) open", async () => {
    mockStaffApi(defaults({ 'PUT /api/admin/fees/rules': apiError(409, 'conflict', 'Nope, not allowed.') }));
    renderApp('/admin/fees');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a rate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a rate' });
    await userEvent.type(within(dialog).getByLabelText('Percentage (%)'), '2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save rate' }));
    expect(await within(dialog).findByText('Nope, not allowed.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Percentage (%)')).toHaveValue('2');
  });

  it('removes a rate that is not a catch-all, after a confirmation', async () => {
    const extra = feeRule({ id: 'fee_card_eur_0000001', method: 'card', currency: 'EUR', percentBps: 120, fixedAmount: 20 });
    let gone = false;
    const m = mockStaffApi(
      defaults({
        'GET /api/admin/fees/defaults': () => ({
          body: feeDefaults({ rules: gone ? [feeRule(), EUR_DEFAULT] : [feeRule(), EUR_DEFAULT, extra] }),
        }),
        'DELETE /api/admin/fees/rules/fee_card_eur_0000001': () => {
          gone = true;
          return ok;
        },
      }),
    );
    renderApp('/admin/fees');
    await userEvent.click(await screen.findByRole('button', { name: /^Remove the rate for card, EUR/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove this rate?' });
    expect(within(dialog).getByText(/Payments that were already processed keep the rate they were charged/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove rate' }));
    await waitFor(() =>
      expect(m.calls.some((c) => c.method === 'DELETE' && c.url === '/api/admin/fees/rules/fee_card_eur_0000001')).toBe(true),
    );
    expect(await screen.findByText('Rate removed')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Remove the rate for card, EUR/ })).not.toBeInTheDocument());
  });

  it('cancelling a dialog sends nothing', async () => {
    const m = mockStaffApi(defaults());
    renderApp('/admin/fees');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a rate' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(m.calls.some((c) => c.method !== 'GET')).toBe(false);
  });

  it('says so when the fees cannot be loaded, and retries', async () => {
    let fail = true;
    mockStaffApi(
      defaults({ 'GET /api/admin/fees/defaults': () => (fail ? apiError(500, 'internal_error', 'Boom.') : { body: feeDefaults() }) }),
    );
    renderApp('/admin/fees');
    expect(await screen.findByText('We could not load the fees')).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('table', { name: 'Platform default rates' })).toBeInTheDocument();
  });
});

describe('fee calculator', () => {
  const routes = (extra: Routes = {}): Routes => ({
    ...as('admin', stepped),
    'GET /api/admin/fees/defaults': { body: feeDefaults() },
    'GET /api/admin/fees/preview': () => ({
      body: preview({ fee: 320, net: 9_680, percentBps: 290, fixedAmount: 30, source: 'default', ruleId: 'fee_default_usd' }),
    }),
    ...extra,
  });

  it('asks the server for the fee of the amount (in minor units) and explains it: percentage first, then the fixed amount', async () => {
    const m = mockStaffApi(routes());
    renderApp('/admin/fees');
    const calc = await screen.findByRole('region', { name: 'Fee calculator' });
    await waitFor(() =>
      expect(lastQuery(m.calls, '/api/admin/fees/preview')).toEqual({
        method: 'card',
        currency: 'USD',
        installments: '1',
        amount: '10000',
      }),
    );
    expect(await within(calc).findByText('$3.20')).toBeInTheDocument();
    expect(within(calc).getByText('$96.80')).toBeInTheDocument();
    expect(within(calc).getByText('Platform rate')).toBeInTheDocument();
    expect(within(calc).getByText(/2\.9 % of \$100\.00 = \$2\.90, plus \$0\.30 fixed\./)).toBeInTheDocument();
  });

  it('follows the form: another currency, method and installments are asked for again; an unusable amount asks nothing', async () => {
    const m = mockStaffApi(routes());
    renderApp('/admin/fees');
    const calc = await screen.findByRole('region', { name: 'Fee calculator' });
    await waitFor(() => expect(lastQuery(m.calls, '/api/admin/fees/preview')).toBeTruthy());
    await userEvent.selectOptions(within(calc).getByLabelText('Currency'), 'EUR');
    await userEvent.selectOptions(within(calc).getByLabelText('Method'), 'apple_pay');
    await userEvent.clear(within(calc).getByLabelText('Installments'));
    await userEvent.type(within(calc).getByLabelText('Installments'), '6');
    await userEvent.clear(within(calc).getByLabelText('Amount'));
    await userEvent.type(within(calc).getByLabelText('Amount'), '49.90');
    await waitFor(() =>
      expect(lastQuery(m.calls, '/api/admin/fees/preview')).toEqual({
        method: 'apple_pay',
        currency: 'EUR',
        installments: '6',
        amount: '4990',
      }),
    );
    const before = m.calls.filter((c) => c.url.startsWith('/api/admin/fees/preview')).length;
    await userEvent.clear(within(calc).getByLabelText('Amount'));
    await userEvent.type(within(calc).getByLabelText('Amount'), '0');
    expect(await within(calc).findByText('Enter an amount from 0.01 to 999,999.99')).toBeInTheDocument();
    expect(within(calc).getByText('Enter an amount to see the fee.')).toBeInTheDocument();
    expect(m.calls.filter((c) => c.url.startsWith('/api/admin/fees/preview')).length).toBe(before);
  });

  it("shows the server's message when the calculation is refused", async () => {
    mockStaffApi(routes({ 'GET /api/admin/fees/preview': apiError(400, 'validation_error', 'Please check the highlighted fields.') }));
    renderApp('/admin/fees');
    expect(
      await within(await screen.findByRole('region', { name: 'Fee calculator' })).findByText('Please check the highlighted fields.'),
    ).toBeInTheDocument();
  });
});

describe("a merchant's pricing (merchant page)", () => {
  const detail = {
    ...merchant(),
    kycSubmittedAt: '2026-04-01T09:00:00.000Z',
    kycReviewedAt: '2026-04-02T09:00:00.000Z',
    kycRejectionReason: null,
    blockedAt: null,
    blockedBy: null,
    blockReason: null,
    users: [merchant().owner],
    payoutAccounts: [],
    live: [],
    recentPayments: [],
    recentActivity: [],
  };
  const withRule = merchantFees({
    rules: [customRule()],
    schedule: [
      feeRate({ source: 'merchant', percentBps: 500, fixedAmount: 100, ruleId: 'fee_custom_0000000001' }),
      feeRate({ method: 'apple_pay' }),
      feeRate({ currency: 'EUR', percentBps: 150, fixedAmount: 25, ruleId: 'fee_default_eur' }),
    ],
  });
  const routes = (role: Role, fees = withRule, extra: Routes = {}): Routes => ({
    ...as(role, stepped),
    'GET /api/admin/merchants/acct_merchant_0000001': { body: detail },
    'GET /api/admin/merchants/acct_merchant_0000001/fees': () => ({ body: fees }),
    'GET /api/admin/fees/preview': { body: preview() },
    ...extra,
  });

  it('lists the custom rate, marks what is custom and what is default, and previews with this merchant', async () => {
    const m = mockStaffApi(routes('admin'));
    renderApp('/admin/merchants/acct_merchant_0000001');
    const custom = await screen.findByRole('table', { name: 'Custom rates of this merchant' });
    expect(await within(custom).findByText('5 % + $1.00')).toBeInTheDocument();
    expect(within(custom).getByText('Sam Reviewer')).toBeInTheDocument();
    const schedule = screen.getByRole('table', { name: /Rates that apply to a single payment/ });
    expect(within(schedule).getByText('Custom')).toBeInTheDocument();
    expect(within(schedule).getAllByText('Default').length).toBe(2);
    await waitFor(() =>
      expect(lastQuery(m.calls, '/api/admin/fees/preview')).toMatchObject({ accountId: 'acct_merchant_0000001', amount: '10000' }),
    );
    expect(await screen.findByText('Custom rate')).toBeInTheDocument();
  });

  it('a new rate is added for THIS merchant (accountId in the body)', async () => {
    const m = mockStaffApi(
      routes('admin', merchantFees(), { 'PUT /api/admin/fees/rules': (_u, b) => ({ body: customRule(b as Record<string, unknown>) }) }),
    );
    renderApp('/admin/merchants/acct_merchant_0000001');
    expect(await screen.findByText('This merchant pays the platform rates.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add a rate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a rate' });
    await userEvent.type(within(dialog).getByLabelText('Percentage (%)'), '5');
    await userEvent.type(within(dialog).getByLabelText(/^Fixed amount/), '1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save rate' }));
    await waitFor(() => expect(m.calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(m.calls.find((c) => c.method === 'PUT')!.body).toEqual({
      accountId: 'acct_merchant_0000001',
      method: '*',
      currency: 'USD',
      installments: 0,
      percentBps: 500,
      fixedAmount: 100,
    });
  });

  it('removing the custom rate sends the delete for that rule', async () => {
    const m = mockStaffApi(routes('admin', withRule, { 'DELETE /api/admin/fees/rules/fee_custom_0000000001': ok }));
    renderApp('/admin/merchants/acct_merchant_0000001');
    await userEvent.click(await screen.findByRole('button', { name: /^Remove the rate for card, USD/ }));
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: 'Remove this rate?' })).getByRole('button', { name: 'Remove rate' }),
    );
    await waitFor(() => expect(m.calls.some((c) => c.method === 'DELETE')).toBe(true));
  });

  it('support and reviewer see the pricing but cannot change it', async () => {
    for (const role of ['support', 'reviewer'] as const) {
      mockStaffApi(routes(role));
      const { unmount } = renderApp('/admin/merchants/acct_merchant_0000001');
      expect(await screen.findByRole('table', { name: 'Custom rates of this merchant' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add a rate' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Change the rate for/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Remove the rate for/ })).not.toBeInTheDocument();
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it('a failure to load the pricing does not break the rest of the page', async () => {
    mockStaffApi(
      routes('admin', withRule, { 'GET /api/admin/merchants/acct_merchant_0000001/fees': apiError(500, 'internal_error', 'Boom.') }),
    );
    renderApp('/admin/merchants/acct_merchant_0000001');
    expect(await screen.findByText('We could not load the fees')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Grace Hopper' })).toBeInTheDocument();
  });
});
