import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach } from 'vitest';
import type { PaymentDto, PaymentSessionDto, PayoutDto } from '@cashew/shared';
import { mockApi, renderApp, session } from '../../test/helpers';

const payment = (over: Partial<PaymentDto> = {}): PaymentDto => ({
  id: 'pay_1',
  mode: 'test',
  amount: 5000,
  currency: 'USD',
  fee: 175,
  net: 4825,
  status: 'succeeded',
  method: 'card',
  cardBrand: 'visa',
  description: 'Coffee',
  customerEmail: 'sam@example.com',
  failureCode: null,
  createdAt: '2026-01-02T10:00:00.000Z',
  ...over,
});
const sessionDto = (over: Partial<PaymentSessionDto> = {}): PaymentSessionDto => ({
  id: 'pay_1',
  object: 'payment_session',
  mode: 'test',
  amount: 2500,
  currency: 'USD',
  status: 'open',
  description: null,
  customerEmail: null,
  metadata: {},
  checkoutUrl: 'http://localhost:5173/pay/pay_1',
  expiresAt: '2099-01-01T00:00:00.000Z',
  createdAt: '2026-01-02T10:00:00.000Z',
  ...over,
});
const payout: PayoutDto = {
  id: 'po_1',
  mode: 'live',
  currency: 'USD',
  amount: 2000,
  status: 'pending',
  destination: 'Tron (TRC20) · TR7NHq…Lj6t',
  network: 'tron',
  fee: 500,
  usdtAmount: 1500,
  exchangeRate: null,
  txHash: null,
  createdAt: '2026-01-03T00:00:00.000Z',
  failureReason: null,
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('payments flows', () => {
  it('creates a payment session with the amount in minor units and shows the checkout link', async () => {
    const user = userEvent.setup();
    const api = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/payments?')) return { body: { data: [], nextCursor: null } };
      if (url === '/api/payment-sessions' && init.method === 'POST')
        return { status: 201, body: sessionDto({ amount: 1234, currency: 'EUR' }) };
      return undefined;
    });
    renderApp('/payments');
    await user.click((await screen.findAllByRole('button', { name: 'Create payment' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Create payment' });
    const amount = within(dialog).getByLabelText(/Amount/);
    await user.clear(amount);
    await user.type(amount, '12.345');
    await user.click(within(dialog).getByRole('button', { name: 'Create payment link' }));
    expect(await within(dialog).findByText(/at most 2 decimals/)).toBeInTheDocument();
    expect(api.calls.some((c) => c.url === '/api/payment-sessions')).toBe(false);
    await user.clear(amount);
    await user.type(amount, '12.34');
    await user.selectOptions(within(dialog).getByLabelText('Currency'), 'EUR');
    await user.type(within(dialog).getByLabelText(/Description/), 'Order 1');
    await user.type(within(dialog).getByLabelText(/Customer email/), 'sam@example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Create payment link' }));
    const done = await screen.findByRole('dialog', { name: 'Payment link ready' });
    expect(api.calls.find((c) => c.url === '/api/payment-sessions')!.body).toEqual({
      mode: 'test',
      amount: 1234,
      currency: 'EUR',
      description: 'Order 1',
      customerEmail: 'sam@example.com',
    });
    expect(within(done).getByText('http://localhost:5173/pay/pay_1')).toBeInTheDocument();
    const open = within(done).getByRole('link', { name: 'Open checkout' });
    expect(open).toHaveAttribute('target', '_blank');
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    // test mode shows the quick reference of test cards
    expect(within(done).getByText('Test mode — no real money moves')).toBeInTheDocument();
    expect(within(done).getByText('4242 4242 4242 4242')).toBeInTheDocument();
  });

  it('rejects an invalid email before calling the API', async () => {
    const user = userEvent.setup();
    const api = mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/payments?')) return { body: { data: [], nextCursor: null } };
      return undefined;
    });
    renderApp('/payments');
    await user.click((await screen.findAllByRole('button', { name: 'Create payment' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Create payment' });
    await user.type(within(dialog).getByLabelText(/Customer email/), 'not-an-email');
    await user.click(within(dialog).getByRole('button', { name: 'Create payment link' }));
    expect(await within(dialog).findByText('Enter a valid email address')).toBeInTheDocument();
    expect(api.calls.some((c) => c.url === '/api/payment-sessions')).toBe(false);
  });

  it('can still add an instant simulated payment in test mode', async () => {
    const user = userEvent.setup();
    const api = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/payments?')) return { body: { data: [], nextCursor: null } };
      if (url === '/api/payments/test' && init.method === 'POST') return { status: 201, body: payment({ amount: 1234, currency: 'EUR' }) };
      return undefined;
    });
    renderApp('/payments');
    await user.click((await screen.findAllByRole('button', { name: 'Create payment' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Create payment' });
    await user.click(within(dialog).getByText('Add a simulated payment instantly (no checkout)'));
    const amount = within(dialog).getByLabelText(/Amount/);
    await user.clear(amount);
    await user.type(amount, '12.34');
    await user.selectOptions(within(dialog).getByLabelText('Currency'), 'EUR');
    await user.click(within(dialog).getByRole('button', { name: 'Add simulated payment' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.calls.find((c) => c.url === '/api/payments/test')!.body).toEqual({ amount: 1234, currency: 'EUR', outcome: 'succeeded' });
    expect(api.calls.some((c) => c.url === '/api/payment-sessions')).toBe(false);
  });

  it('hides the simulated-payment option and test cards in live mode', async () => {
    localStorage.setItem('cw.mode', 'live');
    const user = userEvent.setup();
    const api = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session({}, { kycStatus: 'approved', liveEnabled: true }) };
      if (url.startsWith('/api/payments?')) return { body: { data: [], nextCursor: null } };
      if (url === '/api/payment-sessions' && init.method === 'POST') return { status: 201, body: sessionDto({ mode: 'live' }) };
      return undefined;
    });
    renderApp('/payments');
    await user.click((await screen.findAllByRole('button', { name: 'Create payment' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Create payment' });
    expect(within(dialog).queryByText(/simulated payment instantly/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Create payment link' }));
    const done = await screen.findByRole('dialog', { name: 'Payment link ready' });
    expect(api.calls.find((c) => c.url === '/api/payment-sessions')!.body).toMatchObject({ mode: 'live', amount: 2500, currency: 'USD' });
    expect(within(done).queryByText('4242 4242 4242 4242')).not.toBeInTheDocument();
    expect(within(done).queryByText(/Test mode/)).not.toBeInTheDocument();
  });

  it('never offers a pending state: statuses are succeeded, failed or refunded, and a failed payment cannot be refunded', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/payments?')) return { body: { data: [payment({ status: 'failed', net: 0, fee: 0 })], nextCursor: null } };
      if (url === '/api/payments/pay_1') return { body: payment({ status: 'failed', net: 0, fee: 0 }) };
      return undefined;
    });
    renderApp('/payments?payment=pay_1');
    const drawer = await screen.findByRole('dialog', { name: 'Payment details' });
    expect(await within(drawer).findByText('Failed')).toBeInTheDocument();
    expect(within(drawer).queryByText(/pending|Waiting for the customer/i)).not.toBeInTheDocument();
    expect(within(drawer).queryByRole('link', { name: 'Open checkout' })).not.toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: 'Refund payment' })).not.toBeInTheDocument();
  });

  it('opens the drawer from ?payment=, confirms and refunds, and shows API errors', async () => {
    const user = userEvent.setup();
    let fail = true;
    const api = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/payments?')) return { body: { data: [payment()], nextCursor: null } };
      if (url === '/api/payments/pay_1' && !init.method) return { body: payment() };
      if (url === '/api/payments/pay_1/refund') {
        if (fail) {
          fail = false;
          return { status: 409, body: { error: { code: 'conflict', message: 'Already refunded.' } } };
        }
        return { body: payment({ status: 'refunded' }) };
      }
      return undefined;
    });
    renderApp('/payments?payment=pay_1');
    const drawer = await screen.findByRole('dialog', { name: 'Payment details' });
    await user.click(await within(drawer).findByRole('button', { name: 'Refund payment' }));
    const confirm = await screen.findByRole('dialog', { name: 'Refund this payment?' });
    await user.click(within(confirm).getByRole('button', { name: /Refund \$50\.00/ }));
    expect(await within(drawer).findByText('Already refunded.')).toBeInTheDocument();
    // retry works and the button disappears once refunded
    await user.click(within(drawer).getByRole('button', { name: 'Refund payment' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Refund this payment?' })).getByRole('button', { name: /Refund \$50\.00/ }),
    );
    await waitFor(() => expect(api.calls.filter((c) => c.url.endsWith('/refund'))).toHaveLength(2));
    expect(api.calls.find((c) => c.url.endsWith('/refund'))!.method).toBe('POST');
  });

  it('does not offer a refund for failed payments', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/payments?'))
        return { body: { data: [payment({ status: 'failed', failureCode: 'card_declined' })], nextCursor: null } };
      if (url === '/api/payments/pay_1') return { body: payment({ status: 'failed', failureCode: 'card_declined' }) };
      return undefined;
    });
    renderApp('/payments?payment=pay_1');
    const drawer = await screen.findByRole('dialog', { name: 'Payment details' });
    expect(await within(drawer).findByText('card_declined')).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: 'Refund payment' })).not.toBeInTheDocument();
  });

  it('shows the live-mode empty state', async () => {
    localStorage.setItem('cw.mode', 'live');
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session({}, { kycStatus: 'approved', liveEnabled: true }) };
      if (url.startsWith('/api/payments?')) return { body: { data: [], nextCursor: null } };
      return undefined;
    });
    renderApp('/payments');
    expect(await screen.findByText('Live payments will appear here')).toBeInTheDocument();
  });
});

describe('balances withdrawal flow', () => {
  it('re-confirms the password on recent_auth_required, then retries the withdrawal automatically', async () => {
    localStorage.setItem('cw.mode', 'live');
    const user = userEvent.setup();
    let attempts = 0;
    const api = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session({ mfaEnabled: true }, { kycStatus: 'approved', liveEnabled: true }) };
      if (url.startsWith('/api/balances'))
        return {
          body: {
            mode: 'live',
            settlementDays: 2,
            balances: [
              { currency: 'USD', available: 10_000, pending: 500 },
              { currency: 'EUR', available: 0, pending: 0 },
            ],
          },
        };
      if (url === '/api/payouts/terms')
        return {
          body: {
            feeUsd: 500,
            minUsd: 10_000,
            minEur: 10_000,
            minBrl: 10_000,
            eurUsdRatePpm: null,
            brlUsdRatePpm: 180_000,
            rateUpdatedAt: null,
            maxWithdrawalUsd: 5_000_000,
            maxDailyUsd: 10_000_000,
            walletCooloffHours: 24,
            pausedUntil: null,
          },
        };
      if (url.startsWith('/api/payouts?')) return { body: { data: [], nextCursor: null } };
      if (url.startsWith('/api/payouts/readiness'))
        return {
          body: {
            mode: 'live',
            canPayout: true,
            requirements: ['identity', 'two_step', 'payout_account'].map((id) => ({ id, required: true, met: true })),
            payoutAccounts: [
              {
                id: 'bank_1',
                network: 'tron',
                name: 'Main wallet',
                label: 'Tron (TRC20) · TXyz12…9aBc',
                status: 'approved',
                rejectionReason: null,
                createdAt: '2026-01-01T00:00:00.000Z',
              },
            ],
          },
        };
      if (url === '/api/auth/reauth' && init.method === 'POST') return { body: { ok: true } };
      if (url === '/api/payouts' && init.method === 'POST') {
        attempts++;
        if (attempts === 1) return { status: 403, body: { error: { code: 'recent_auth_required', message: 'Confirm your password.' } } };
        return { status: 201, body: payout };
      }
      return undefined;
    });
    renderApp('/balances');
    const cards = await screen.findAllByRole('article');
    expect(within(cards[0]!).getByText('$100.00')).toBeInTheDocument();
    expect(within(cards[1]!).getByRole('button', { name: 'Withdraw' })).toBeDisabled();
    await user.click(within(cards[0]!).getByRole('button', { name: 'Withdraw' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw USD in USDT' });
    const amount = within(dialog).getByLabelText(/Amount/);
    await within(dialog).findByText(/Minimum:/);
    await user.type(amount, '150');
    await user.click(within(dialog).getByRole('button', { name: 'Request withdrawal' }));
    expect(await within(dialog).findByText(/at most US\$100\.00/)).toBeInTheDocument();
    await user.clear(amount);
    await user.type(amount, '100.00');
    await user.type(within(dialog).getByLabelText('Authenticator code'), '123456');
    await user.click(within(dialog).getByRole('button', { name: 'Request withdrawal' }));
    const reauth = await screen.findByRole('dialog', { name: "Confirm it's you" });
    await user.type(within(reauth).getByLabelText('Password'), 'Demo-Password-2026!');
    await user.click(within(reauth).getByRole('button', { name: 'Confirm password' }));
    await waitFor(() => expect(attempts).toBe(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const posts = api.calls.filter((c) => c.url === '/api/payouts' && c.method === 'POST');
    expect(posts.map((c) => c.body)).toEqual([
      { mode: 'live', currency: 'USD', amount: 10_000, payoutAccountId: 'bank_1', totpCode: '123456', expectedUsdtAmount: 9_500 },
      { mode: 'live', currency: 'USD', amount: 10_000, payoutAccountId: 'bank_1', totpCode: '123456', expectedUsdtAmount: 9_500 },
    ]);
    expect(api.calls.find((c) => c.url === '/api/auth/reauth')!.body).toEqual({ password: 'Demo-Password-2026!' });
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('Demo-Password');
  });

  it('falls back to a banner that points to Security settings when the server still refuses a live withdrawal for two-factor authentication', async () => {
    localStorage.setItem('cw.mode', 'live');
    const user = userEvent.setup();
    mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session({}, { kycStatus: 'approved', liveEnabled: true }) };
      if (url.startsWith('/api/balances'))
        return {
          body: {
            mode: 'live',
            settlementDays: 2,
            balances: [
              { currency: 'USD', available: 10_000, pending: 0 },
              { currency: 'EUR', available: 0, pending: 0 },
            ],
          },
        };
      if (url === '/api/payouts/terms')
        return {
          body: {
            feeUsd: 500,
            minUsd: 10_000,
            minEur: 10_000,
            minBrl: 10_000,
            eurUsdRatePpm: null,
            brlUsdRatePpm: 180_000,
            rateUpdatedAt: null,
            maxWithdrawalUsd: 5_000_000,
            maxDailyUsd: 10_000_000,
            walletCooloffHours: 24,
            pausedUntil: null,
          },
        };
      if (url.startsWith('/api/payouts?')) return { body: { data: [], nextCursor: null } };
      if (url.startsWith('/api/payouts/readiness'))
        return {
          body: {
            mode: 'live',
            canPayout: false,
            requirements: [
              { id: 'identity', required: true, met: true },
              { id: 'two_step', required: true, met: false },
              { id: 'payout_account', required: true, met: true },
            ],
            payoutAccounts: [
              {
                id: 'bank_1',
                network: 'tron',
                name: 'Main wallet',
                label: 'Tron (TRC20) · TXyz12…9aBc',
                status: 'approved',
                rejectionReason: null,
                createdAt: '2026-01-01T00:00:00.000Z',
              },
            ],
          },
        };
      if (url === '/api/payouts' && init.method === 'POST')
        return { status: 403, body: { error: { code: 'forbidden', message: 'MFA required' } } };
      return undefined;
    });
    renderApp('/balances');
    await user.click(within((await screen.findAllByRole('article'))[0]!).getByRole('button', { name: 'Withdraw' }));
    const dialog = await screen.findByRole('dialog');
    // the checklist already says so, before anything is typed; the submit stays disabled
    expect(await within(dialog).findByRole('link', { name: 'Turn on' })).toHaveAttribute('href', '/settings?tab=security');
    expect(within(dialog).getByRole('button', { name: 'Request withdrawal' })).toBeDisabled();
  });
});

const overviewCurrency = (currency: 'USD' | 'EUR', over: Record<string, unknown> = {}) => ({
  currency,
  gross: 0,
  net: 0,
  fees: 0,
  succeededCount: 0,
  failedCount: 0,
  successRate: 0,
  previousGross: 0,
  series: [],
  refunded: { count: 0, amount: 0 },
  methods: [],
  cardBrands: [],
  ...over,
});

describe('home', () => {
  it('keeps the header clean: the eye sits beside the name; the right side has only currency and period (no search shortcut, no create button: both live in Payments)', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/overview'))
        return { body: { mode: 'test', days: 30, currencies: [overviewCurrency('USD'), overviewCurrency('EUR')], recent: [] } };
      if (url.startsWith('/api/balances'))
        return {
          body: {
            mode: 'test',
            settlementDays: 2,
            balances: [
              { currency: 'USD', available: 0, pending: 0 },
              { currency: 'EUR', available: 0, pending: 0 },
            ],
          },
        };
      return undefined;
    });
    renderApp('/home');
    expect(await screen.findByRole('heading', { name: 'Hello, Ada' })).toBeInTheDocument();
    const controls = document.querySelector('.home-controls')!;
    expect(within(controls as HTMLElement).queryByRole('link', { name: 'Search payments' })).not.toBeInTheDocument();
    expect(controls.querySelector('a[href="/payments"]')).toBeNull();
    expect(within(controls as HTMLElement).queryByRole('button', { name: 'Create payment' })).not.toBeInTheDocument(); // the Payments page has it
    expect(within(controls as HTMLElement).getByRole('button', { name: /Time range/ })).toBeInTheDocument();
    expect(within(controls as HTMLElement).queryByRole('button', { name: 'Hide amounts' })).not.toBeInTheDocument(); // it sits next to the name now
    expect(within(controls as HTMLElement).getByRole('button', { name: /^Currency: / })).toBeInTheDocument(); // one button that opens the list
    // the eye is beside the greeting, outside the heading (the heading keeps its plain name)
    const row = document.querySelector('.greet-row')!;
    const eye = within(row as HTMLElement).getByRole('button', { name: 'Hide amounts' });
    expect(eye).toHaveClass('eye-btn');
    expect(eye).toHaveAttribute('aria-pressed', 'false');
    expect(within(row as HTMLElement).getByRole('heading', { name: 'Hello, Ada' })).toBeInTheDocument();
    expect(eye.closest('h1')).toBeNull();
    // Payments is still one click away from the sidebar
    expect(screen.getAllByRole('link', { name: 'Payments' }).length).toBeGreaterThan(0);
  });

  it('shows the empty state with a create-payment action for new accounts', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/overview'))
        return { body: { mode: 'test', days: 30, currencies: [overviewCurrency('USD'), overviewCurrency('EUR')], recent: [] } };
      if (url.startsWith('/api/balances'))
        return {
          body: {
            mode: 'test',
            settlementDays: 2,
            balances: [
              { currency: 'USD', available: 0, pending: 0 },
              { currency: 'EUR', available: 0, pending: 0 },
            ],
          },
        };
      return undefined;
    });
    renderApp('/home');
    expect(await screen.findByText('Welcome to Cash.ew')).toBeInTheDocument();
    // The empty state is text only: no decorative icon above the title.
    expect(document.querySelector('.empty .empty-icon')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Create payment' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Hello, Ada' })).toBeInTheDocument();
    for (const label of ['Approved', 'Available balance']) expect(screen.getByRole('article', { name: label })).toBeInTheDocument();
    for (const gone of ['Pending', 'Refunded']) expect(screen.queryByRole('article', { name: gone })).not.toBeInTheDocument();
    expect(screen.queryByText('Pending')).not.toBeInTheDocument();
  });

  it('shows KPIs and method cards, and the eye button masks every amount', async () => {
    const user = userEvent.setup();
    localStorage.removeItem('cw.hideAmounts');
    const usd = overviewCurrency('USD', {
      gross: 12_345,
      succeededCount: 3,
      previousGross: 10_000,
      refunded: { count: 1, amount: 900 },
      series: [
        { date: '2026-11-11', gross: 5_000, previousGross: 4_000, count: 1 },
        { date: '2026-11-12', gross: 7_345, previousGross: 6_000, count: 2 },
      ],
      methods: [
        { method: 'card', total: 10, approved: 8, successRate: 0.8, amount: 12_345, series: [1, 2] },
        { method: 'apple_pay', total: 2, approved: 2, successRate: 1, amount: 2_000, series: [0, 2] },
      ],
      cardBrands: [
        { brand: 'visa', total: 4, approved: 3, successRate: 0.75, amount: 9_000, series: [1, 2] },
        { brand: 'mastercard', total: 5, approved: 5, successRate: 1, amount: 3_345, series: [0, 5] },
      ],
    });
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/overview'))
        return { body: { mode: 'test', days: 30, currencies: [usd, overviewCurrency('EUR')], recent: [] } };
      if (url.startsWith('/api/balances'))
        return {
          body: {
            mode: 'test',
            settlementDays: 2,
            balances: [
              { currency: 'USD', available: 99_900, pending: 0 },
              { currency: 'EUR', available: 0, pending: 0 },
            ],
          },
        };
      return undefined;
    });
    renderApp('/home');
    const approved = await screen.findByRole('article', { name: 'Approved' });
    expect(await within(approved).findByText('$123.45')).toBeInTheDocument();
    expect(within(approved).getByText('3 transactions')).toBeInTheDocument();
    expect(within(approved).getByText('+23.45%')).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Pending' })).not.toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Refunded' })).not.toBeInTheDocument(); // refund data lives on the KPI page, not on Home
    expect(within(await screen.findByRole('article', { name: 'Available balance' })).getByText('$999.00')).toBeInTheDocument();
    // the card is split per network, each with its own approval rate; there is no combined "Card" card any more
    expect(screen.queryByRole('article', { name: /^Card approval rate/ })).not.toBeInTheDocument();
    const visa = screen.getByRole('article', { name: 'Visa approval rate' });
    expect(within(visa).getByText('75%')).toBeInTheDocument();
    expect(within(visa).getByText('3/4')).toBeInTheDocument();
    expect(within(visa).getByText('$90.00')).toBeInTheDocument();
    const mc = screen.getByRole('article', { name: 'Mastercard approval rate' });
    expect(within(mc).getByText('100%')).toBeInTheDocument();
    expect(within(mc).getByText('5/5')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Apple Pay approval rate' })).getByText('2/2')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Google Pay approval rate' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: /bank transfer/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Hide amounts' }));
    expect(within(visa).queryByText('$90.00')).toBeNull(); // per-network amounts are masked too
    expect(within(approved).queryByText('$123.45')).toBeNull();
    expect(within(approved).getByText('••••')).toBeInTheDocument();
    expect(localStorage.getItem('cw.hideAmounts')).toBe('1');
    await user.click(screen.getByRole('button', { name: 'Show amounts' }));
    expect(within(approved).getByText('$123.45')).toBeInTheDocument();
  });
});
