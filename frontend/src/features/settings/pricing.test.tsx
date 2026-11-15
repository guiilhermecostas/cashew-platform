import { configure, screen, within } from '@testing-library/react';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, session } from '../../test/helpers';

// The page is a lazy chunk (it pulls in the phone-number library): load it once up front so the first test does not pay for it.
beforeAll(async () => {
  await import('./SettingsPage');
}, 120000);

vi.setConfig({ testTimeout: 20000 });
configure({ asyncUtilTimeout: 6000 });
afterEach(() => vi.unstubAllGlobals());

const row = (over: Record<string, unknown> = {}) => ({
  method: 'card',
  currency: 'USD',
  installments: 1,
  percentBps: 290,
  fixedAmount: 30,
  ...over,
});

describe('Settings > Pricing', () => {
  it("shows the merchant's own rates by currency, in words (percentage + fixed amount), and nothing it should not", async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/account/pricing')
        return {
          body: {
            data: [
              row({ percentBps: 500, fixedAmount: 100 }),
              row({ method: 'apple_pay' }),
              row({ method: 'card', installments: 3, percentBps: 450, fixedAmount: 0 }),
              row({ currency: 'EUR', percentBps: 150, fixedAmount: 25 }),
            ],
          },
        };
      return undefined;
    });
    renderApp('/settings?tab=pricing');
    const usd = await screen.findByRole('table', { name: 'Fees for USD payments' });
    expect(await within(usd).findByText('5 % + $1.00')).toBeInTheDocument();
    expect(within(usd).getByText('2.9 % + $0.30')).toBeInTheDocument();
    expect(within(usd).getByText('4.5 %')).toBeInTheDocument();
    expect(within(usd).getByText('3 installments')).toBeInTheDocument();
    expect(within(usd).getAllByText('Single payment')).toHaveLength(2);
    const eur = screen.getByRole('table', { name: 'Fees for EUR payments' });
    expect(within(eur).getByText(/1\.5 % \+ .*0\.25/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Pricing' })).toBeInTheDocument();
    expect(screen.getAllByText(/percentage of the amount first, then the fixed amount/)).toHaveLength(2);
    // read-only: no way to edit it here
    expect(screen.queryByRole('button', { name: /change|edit|save|add/i })).not.toBeInTheDocument();
  });

  it('says so when it cannot be loaded, and offers to try again', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url === '/api/account/pricing') return { status: 500, body: { error: { code: 'internal_error', message: 'Boom.' } } };
      return undefined;
    });
    renderApp('/settings?tab=pricing');
    expect(await screen.findByText('We couldn’t load your pricing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
