import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PayoutDto } from '@cashew/shared';
import { mockApi, renderApp, session } from '../../test/helpers';

/** Withdrawing BRL by Pix from the Balances page (ADR-0034): the fee is shown on top before anything is sent, one Idempotency-Key per request, and a Pix row reads like one. */
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 8000 });
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const pixTerms = {
  fee: 300,
  min: 1_000,
  maxPerTransfer: 5_000_000,
  maxDaily: 10_000_000,
  maxPerHour: 10,
  approvalThreshold: 1_000_000,
  keyCooloffHours: 24,
  pausedUntil: null,
};
const created: PayoutDto = {
  id: 'po_pix1',
  mode: 'test',
  currency: 'BRL',
  amount: 10_300,
  status: 'pending',
  destination: 'Test Pix key (simulated)',
  network: null,
  fee: 300,
  usdtAmount: 0,
  exchangeRate: null,
  txHash: null,
  createdAt: '2026-01-03T10:00:00.000Z',
  failureReason: null,
  rail: 'pix',
  pixKeyType: 'random',
  netAmount: 10_000,
  endToEndId: null,
  source: 'dashboard',
  awaitingApproval: false,
};
const serve = (rows: PayoutDto[] = []) =>
  mockApi((url, init) => {
    if (url === '/api/auth/session') return { body: session() };
    if (url.startsWith('/api/balances'))
      return { body: { mode: 'test', settlementDays: 2, balances: [{ currency: 'BRL', available: 500_000, pending: 0 }] } };
    if (url.startsWith('/api/payouts/pix-terms')) return { body: pixTerms };
    if (url.startsWith('/api/payouts/terms'))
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
    if (url === '/api/payouts' && init.method === 'POST') return { status: 201, body: created };
    if (url.startsWith('/api/payouts')) return { body: { data: rows, nextCursor: null } };
    return undefined;
  });

describe('Withdraw by Pix', () => {
  it('shows what the recipient gets, the fee on top and the total, then sends ONE request with the rail, the total and an Idempotency-Key', async () => {
    const api = serve();
    const user = userEvent.setup();
    renderApp('/balances');
    await user.click(await screen.findByRole('button', { name: 'Withdraw by Pix' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw BRL by Pix' });
    await user.type(within(dialog).getByLabelText(/^Amount the recipient receives/), '100.00');
    const summary = await within(dialog)
      .findByRole('group', { name: 'What will be sent' })
      .catch(() => within(dialog).findByLabelText('What will be sent'));
    expect(summary.textContent).toMatch(/R\$\s?100\.00/);
    expect(summary.textContent).toMatch(/\+\s?R\$\s?3\.00/);
    expect(summary.textContent).toMatch(/R\$\s?103\.00/);
    await user.click(within(dialog).getByRole('button', { name: 'Request withdrawal' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST' && c.url === '/api/payouts')).toBe(true));
    const posts = api.calls.filter((c) => c.method === 'POST' && c.url === '/api/payouts');
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toEqual({ mode: 'test', currency: 'BRL', rail: 'pix', amount: 10_000, expectedTotal: 10_300 });
    expect(posts[0]!.headers['idempotency-key']).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  });

  it('refuses before sending: below the smallest amount, more than the balance with the fee, not a number', async () => {
    const api = serve();
    const user = userEvent.setup();
    renderApp('/balances');
    await user.click(await screen.findByRole('button', { name: 'Withdraw by Pix' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw BRL by Pix' });
    const input = within(dialog).getByLabelText(/^Amount the recipient receives/);
    const submit = within(dialog).getByRole('button', { name: 'Request withdrawal' });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.type(input, '5.00');
    await user.click(submit);
    expect(await within(dialog).findByText(/smallest amount a recipient can receive is/)).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, '5000.00'); // the balance is R$ 5,000.00: with the R$ 3.00 fee it is too much
    await user.click(submit);
    expect(await within(dialog).findByText(/more than you can withdraw/)).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, 'abc');
    await user.click(submit);
    expect(await within(dialog).findByText(/Use numbers only/)).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === 'POST' && c.url === '/api/payouts')).toBe(false);
  });

  it('a Pix withdrawal in the history shows the net amount, the fee, the Pix key and, once paid, the end-to-end id', async () => {
    serve([
      { ...created, id: 'po_a', status: 'paid', endToEndId: 'E00360305202611301200AbCdEfGhIjK' },
      { ...created, id: 'po_b', mode: 'live', awaitingApproval: true },
    ]);
    renderApp('/balances');
    const table = await screen.findByRole('table');
    expect(await within(table).findByText('Awaiting approval')).toBeInTheDocument();
    expect(table.textContent).toMatch(/R\$\s?100\.00/);
    expect(table.textContent).toMatch(/fee R\$\s?3\.00/);
    expect(table.textContent).toContain('Pix key');
    expect(table.textContent).toContain('E0036030…fGhIjK');
  });
});
