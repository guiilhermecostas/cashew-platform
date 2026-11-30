import { configure, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, memberSession, renderApp, renderAppIn, session } from '../../test/helpers';

/** The rolling reserve as the merchant sees it (ADR-0030): ONLY the total held back, per currency, live only, nothing extra when nothing is held. */
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 6000 });
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());
const nbsp = (s: string) => s.replace(/\s/g, ' ');

interface Setup {
  mode?: 'test' | 'live';
  retained?: { currency: 'USD' | 'EUR'; retained: number }[];
  available?: { USD: number; EUR: number };
  who?: ReturnType<typeof session>;
}
const overview = (mode: 'test' | 'live') => ({
  mode,
  days: 30,
  currencies: [
    {
      currency: 'USD',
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
    },
  ],
  recent: [],
});
function setup(o: Setup = {}) {
  const mode = o.mode ?? 'live';
  localStorage.setItem('cw.mode', mode);
  const available = o.available ?? { USD: 3_000, EUR: 0 };
  return mockApi((url) => {
    if (url === '/api/auth/session')
      return { body: o.who ?? session({}, mode === 'live' ? { kycStatus: 'approved', liveEnabled: true } : {}) };
    if (url.startsWith('/api/reserves/summary')) return { body: { data: o.retained ?? [] } };
    if (url.startsWith('/api/balances'))
      return {
        body: {
          mode,
          settlementDays: 2,
          balances: [
            { currency: 'USD', available: available.USD, pending: 1_000 },
            { currency: 'EUR', available: available.EUR, pending: 0 },
          ],
        },
      };
    if (url.startsWith('/api/overview')) return { body: overview(mode) };
    if (url === '/api/payouts/terms')
      return {
        body: {
          feeUsd: 500,
          minUsd: 10_000,
          minEur: 10_000,
          minBrl: 10_000,
          eurUsdRatePpm: 1_085_000,
          brlUsdRatePpm: 180_000,
          rateUpdatedAt: '2026-01-01T00:00:00.000Z',
          maxWithdrawalUsd: 5_000_000,
          maxDailyUsd: 10_000_000,
          walletCooloffHours: 24,
          pausedUntil: null,
        },
      };
    if (url.startsWith('/api/payouts')) return { body: { data: [], nextCursor: null } };
    return url.startsWith('/api/') ? { body: { data: [], nextCursor: null } } : undefined;
  });
}
const asked = (api: ReturnType<typeof setup>) => api.calls.filter((c) => c.url.startsWith('/api/reserves/summary')).length;
const SENTENCE =
  'Held back from your sales for a period of up to 90 days. It can be used to cover chargebacks and is released automatically.';

describe('Balances', () => {
  it('shows what is retained, per currency, with one plain sentence, and never adds it to Available or Pending', async () => {
    setup({
      retained: [
        { currency: 'USD', retained: 125_000 },
        { currency: 'EUR', retained: 4_000 },
      ],
      available: { USD: 3_000, EUR: 500 },
    });
    renderApp('/balances');
    const usd = await screen.findByRole('article', { name: 'USD balance' });
    const eur = screen.getByRole('article', { name: 'EUR balance' });
    const u = await within(usd).findByTestId('retained');
    const e = await within(eur).findByTestId('retained');
    expect(u).toHaveTextContent('Retained');
    expect(u).toHaveTextContent('$1,250.00');
    expect(e).toHaveTextContent('€40.00');
    expect(u).toHaveTextContent(SENTENCE);
    // the balance itself is untouched: Available $30.00, Pending $10.00
    expect(within(usd).getByText('Available').nextElementSibling).toHaveTextContent('$30.00');
    expect(within(usd).getByText('Pending').nextElementSibling).toHaveTextContent('$10.00');
    expect(within(eur).getByText('Available').nextElementSibling).toHaveTextContent('€5.00');
  });

  it('what is retained does not make a withdrawal possible: the form still counts only what is Available', async () => {
    setup({ retained: [{ currency: 'USD', retained: 5_000_000 }], available: { USD: 3_000, EUR: 0 } });
    renderApp('/balances');
    const usd = await screen.findByRole('article', { name: 'USD balance' });
    await within(usd).findByTestId('retained');
    expect(within(usd).getByRole('button', { name: 'Withdraw' })).toBeDisabled(); // $30.00 available is below the minimum, however much is retained
    expect(within(usd).getByText('Withdrawals start at $100.00.')).toBeInTheDocument();
  });

  it('shows nothing extra when nothing is held (no box, no zero line)', async () => {
    const api = setup({ retained: [] });
    renderApp('/balances');
    await screen.findByRole('article', { name: 'USD balance' });
    await waitFor(() => expect(asked(api)).toBe(1));
    expect(screen.queryByTestId('retained')).not.toBeInTheDocument();
    expect(screen.queryByText('Retained')).not.toBeInTheDocument();
  });

  it('is asked for in LIVE mode only: in test mode no request is made and nothing is shown', async () => {
    const api = setup({ mode: 'test', retained: [{ currency: 'USD', retained: 9_999 }] });
    renderApp('/balances');
    await screen.findByRole('article', { name: 'USD balance' });
    expect(asked(api)).toBe(0);
    expect(screen.queryByTestId('retained')).not.toBeInTheDocument();
  });

  it('a team member whose role does not include balances makes no request and sees no line', async () => {
    const api = setup({ who: memberSession(['payments:read']) });
    renderApp('/balances');
    await screen.findByText('You do not have access to this page');
    expect(asked(api)).toBe(0);
    expect(api.calls.some((c) => c.url.startsWith('/api/balances'))).toBe(false);
  });
});

describe('Home', () => {
  it('adds the retained total to the balance caption, only when something is held (live)', async () => {
    setup({ retained: [{ currency: 'USD', retained: 125_000 }] });
    renderApp('/');
    expect(await screen.findByText('Current balance · $1,250.00 retained')).toBeInTheDocument();
  });

  it('keeps the plain caption when nothing is held, makes no request in test mode and none for a role without balances', async () => {
    const none = setup({ retained: [] });
    const a = renderApp('/');
    expect(await screen.findByText('Current balance')).toBeInTheDocument();
    expect(screen.queryByText(/retained/)).not.toBeInTheDocument();
    a.unmount();
    vi.unstubAllGlobals();
    localStorage.clear();
    const test = setup({ mode: 'test', retained: [{ currency: 'USD', retained: 5 }] });
    const b = renderApp('/');
    await screen.findByText('Current balance');
    expect(asked(test)).toBe(0);
    b.unmount();
    vi.unstubAllGlobals();
    localStorage.clear();
    const member = setup({ who: memberSession(['payments:read']) });
    renderApp('/');
    await screen.findByText('Approved');
    expect(asked(member)).toBe(0);
    void none;
  });
});

describe('in Portuguese', () => {
  it('Balances: label, sentence and the money format of the language', async () => {
    setup({ retained: [{ currency: 'USD', retained: 125_000 }] });
    await renderAppIn('/balances', 'pt-BR');
    const usd = await screen.findByRole('article', { name: /USD/ });
    const line = await within(usd).findByTestId('retained');
    expect(line).toHaveTextContent('Retido');
    expect(nbsp(line.textContent ?? '')).toContain('US$ 1.250,00');
    expect(line).toHaveTextContent(
      'Retido das suas vendas por até 90 dias. Pode ser usado para cobrir chargebacks e é liberado automaticamente.',
    );
    expect(screen.queryByText('Retained')).not.toBeInTheDocument();
  });

  it('Home: the caption', async () => {
    setup({ retained: [{ currency: 'USD', retained: 125_000 }] });
    await renderAppIn('/', 'pt-BR');
    const caption = await screen.findByText(/Saldo atual · .* retido/);
    expect(nbsp(caption.textContent ?? '')).toBe('Saldo atual · US$ 1.250,00 retido');
  });
});
