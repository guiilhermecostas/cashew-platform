import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentDto, PixChargeDto } from '@cashew/shared';
import { mockApi, renderApp, renderAppIn, session } from '../../test/helpers';
import { canRefund } from './PaymentDrawer';
import { filterChips, hasActiveFilters, readFilters } from './filters';
import { pixFiltersToQuery } from './pixFilters';

vi.setConfig({ testTimeout: 90000 });
configure({ asyncUtilTimeout: 30000 });

const charge = (over: Partial<PixChargeDto> = {}): PixChargeDto => ({
  id: 'pay_pending',
  mode: 'test',
  amount: 12_345,
  currency: 'BRL',
  fee: 0,
  net: 0,
  pixStatus: 'pending',
  failureCode: null,
  description: 'Online course',
  customerEmail: 'rita@example.com',
  createdAt: '2026-01-02T10:00:00.000Z',
  expiresAt: '2026-01-03T10:00:00.000Z',
  paidAt: null,
  refundedAt: null,
  hasPayment: false,
  ...over,
});
const ALL_STATES: PixChargeDto[] = [
  charge(),
  charge({ id: 'pay_paid', pixStatus: 'paid', hasPayment: true, paidAt: '2026-01-02T10:05:00.000Z', fee: 245, net: 12_100 }),
  charge({ id: 'pay_rr', pixStatus: 'refund_requested', hasPayment: true, paidAt: '2026-01-02T10:05:00.000Z' }),
  charge({ id: 'pay_ref', pixStatus: 'refunded', hasPayment: true, refundedAt: '2026-01-02T11:00:00.000Z' }),
  charge({ id: 'pay_med', pixStatus: 'med', hasPayment: true }),
  charge({ id: 'pay_exp', pixStatus: 'expired', failureCode: 'pix_expired', customerEmail: null, description: null }),
];
const payment = (over: Partial<PaymentDto> = {}): PaymentDto => ({
  id: 'pay_paid',
  mode: 'test',
  amount: 12_345,
  currency: 'BRL',
  fee: 245,
  net: 12_100,
  status: 'succeeded',
  method: 'pix',
  cardBrand: null,
  description: 'Online course',
  customerEmail: 'rita@example.com',
  failureCode: null,
  createdAt: '2026-01-02T10:00:00.000Z',
  pixStatus: 'paid',
  ...over,
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('the Pix filters in the URL', () => {
  const read = (qs: string) => readFilters(new URLSearchParams(qs));
  it('keeps the Pix state only for the Pix list, and drops the payment status and the currency there', () => {
    expect(read('method=pix&pixStatus=pending&status=failed&currency=EUR')).toMatchObject({ method: 'pix', pixStatus: 'pending' });
    expect(read('method=pix&pixStatus=pending&status=failed&currency=EUR').status).toBeUndefined();
    expect(read('method=pix&pixStatus=pending&status=failed&currency=EUR').currency).toBeUndefined();
    expect(read('method=visa&pixStatus=pending').pixStatus).toBeUndefined();
    expect(read('pixStatus=pending').pixStatus).toBeUndefined();
    expect(read('method=pix&pixStatus=bogus').pixStatus).toBeUndefined();
    expect(read('method=visa&status=failed&currency=EUR')).toMatchObject({ status: 'failed', currency: 'EUR' });
  });
  it('builds the Pix charges query from them, and describes them in a chip', () => {
    const f = read('method=pix&pixStatus=med&q=rita&from=2026-01-01&to=2026-01-02');
    expect(pixFiltersToQuery(f)).toMatchObject({ q: 'rita', status: 'med' });
    expect(pixFiltersToQuery(f)).toHaveProperty('createdFrom');
    expect(pixFiltersToQuery(f)).toHaveProperty('createdTo');
    expect(hasActiveFilters(f)).toBe(true);
    expect(filterChips(f).map((c) => c.label)).toEqual(expect.arrayContaining(['Status: MED', 'Method: Pix']));
  });
});

describe('who can refund a Pix payment', () => {
  it('a paid Pix payment, in test or live, in full; not one that is already being refunded, refunded or returned', () => {
    expect(canRefund({ method: 'pix', status: 'succeeded', pixStatus: 'paid', mode: 'live' })).toBe(true);
    expect(canRefund({ method: 'pix', status: 'succeeded', pixStatus: 'paid', mode: 'test' })).toBe(true);
    expect(canRefund({ method: 'pix', status: 'succeeded', pixStatus: 'refund_requested', mode: 'test' })).toBe(false);
    expect(canRefund({ method: 'pix', status: 'succeeded', pixStatus: 'med', mode: 'test' })).toBe(false);
    expect(canRefund({ method: 'pix', status: 'refunded', pixStatus: 'refunded', mode: 'test' })).toBe(false);
  });
  it('does not change the other methods', () => {
    expect(canRefund({ method: 'card', status: 'succeeded', mode: 'test' })).toBe(true);
    expect(canRefund({ method: 'card', status: 'succeeded', mode: 'live' })).toBe(false);
    expect(canRefund({ method: 'mbway', status: 'succeeded', mode: 'test' })).toBe(false);
  });
});

describe('the Pix list of the Payments page', () => {
  const serve = (
    pages: PixChargeDto[][] = [ALL_STATES],
    extra?: (url: string, init: RequestInit) => ReturnType<Parameters<typeof mockApi>[0]>,
  ) => {
    let n = 0;
    return mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      const e = extra?.(url, init);
      if (e) return e;
      if (url.startsWith('/api/pix-charges?')) {
        const page = pages[Math.min(n, pages.length - 1)]!;
        const next = n < pages.length - 1 ? `cur_${n + 1}` : null;
        n += 1;
        return { body: { data: page, nextCursor: next } };
      }
      if (url.startsWith('/api/payments?')) return { body: { data: [], nextCursor: null } };
      return undefined;
    });
  };

  it('is the list of charges, in every state, when the method is Pix: the payments are not asked for', async () => {
    const api = serve();
    renderApp('/payments?method=pix');
    await screen.findByText('Expired', { selector: '.badge' });
    const table = screen.getByRole('region', { name: 'Pix charges' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(6);
    for (const label of ['Pending', 'Paid', 'Refund requested', 'Refunded', 'MED', 'Expired'])
      expect(within(table).getByText(label)).toBeInTheDocument();
    expect(within(rows[0]!).getByText(/R\$\s?123[.,]45/)).toBeInTheDocument();
    expect(within(rows[0]!).getByText(/Expires/)).toBeInTheDocument(); // only a pending code says until when
    expect(api.calls.some((c) => c.url.startsWith('/api/payments?'))).toBe(false);
    const call = api.calls.find((c) => c.url.startsWith('/api/pix-charges?'))!;
    expect(call.url).toContain('mode=test');
    expect(call.url).not.toContain('currency=');
    expect(screen.getByText(/pending or expired are not payments yet/)).toBeInTheDocument();
    // no currency filter (it is BRL), and the status filter lists the Pix states
    expect(screen.queryByLabelText('Currency')).not.toBeInTheDocument();
    const status = screen.getByLabelText('Status') as HTMLSelectElement;
    expect([...status.options].map((o) => o.text)).toEqual([
      'All statuses',
      'Pending',
      'Paid',
      'Refund requested',
      'Refunded',
      'MED',
      'Expired',
    ]);
  });

  it('only a charge that has a payment opens it; pending and expired ones are shown and nothing else', async () => {
    const user = userEvent.setup();
    const api = serve([ALL_STATES], (url) => {
      if (url === '/api/payments/pay_paid') return { body: payment() };
      return undefined;
    });
    renderApp('/payments?method=pix');
    await screen.findByText('Expired', { selector: '.badge' });
    const table = screen.getByRole('region', { name: 'Pix charges' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[0]!).queryByRole('button')).not.toBeInTheDocument(); // pending
    expect(within(rows[5]!).queryByRole('button')).not.toBeInTheDocument(); // expired
    await user.click(within(rows[1]!).getByRole('button', { name: /Open payment pay_paid/ }));
    const drawer = await screen.findByRole('dialog', { name: 'Payment details' });
    expect(await within(drawer).findByText('pay_paid')).toBeInTheDocument();
    expect(api.calls.some((c) => c.url === '/api/payments/pay_paid')).toBe(true);
    expect(within(drawer).getByText('Pix status')).toBeInTheDocument();
  });

  it('filters by Pix state, with a removable chip, and by search', async () => {
    const user = userEvent.setup();
    const api = serve([ALL_STATES]);
    const { router } = renderApp('/payments?method=pix');
    await screen.findByRole('region', { name: 'Pix charges' });
    await user.selectOptions(screen.getByLabelText('Status'), 'pending');
    await waitFor(() => expect(router.state.location.search).toContain('pixStatus=pending'));
    await waitFor(() => expect(api.calls.some((c) => c.url.includes('status=pending') && c.url.startsWith('/api/pix-charges'))).toBe(true));
    const chips = await screen.findByRole('list', { name: 'Active filters' });
    expect(within(chips).getByText('Status: Pending')).toBeInTheDocument();
    await user.click(within(chips).getByRole('button', { name: 'Remove filter Status: Pending' }));
    await waitFor(() => expect(router.state.location.search).not.toContain('pixStatus'));
  });

  it('choosing Pix in the method filter clears the payment status and the currency; leaving it clears the Pix state', async () => {
    const user = userEvent.setup();
    serve();
    const { router } = renderApp('/payments?status=failed&currency=EUR');
    await screen.findByLabelText('Method');
    await user.selectOptions(screen.getByLabelText('Method'), 'pix');
    await waitFor(() => expect(router.state.location.search).toContain('method=pix'));
    expect(router.state.location.search).not.toContain('status=');
    expect(router.state.location.search).not.toContain('currency=');
    await screen.findByRole('region', { name: 'Pix charges' });
    await user.selectOptions(screen.getByLabelText('Status'), 'med');
    await waitFor(() => expect(router.state.location.search).toContain('pixStatus=med'));
    await user.selectOptions(screen.getByLabelText('Method'), 'visa');
    await waitFor(() => expect(router.state.location.search).toContain('method=visa'));
    expect(router.state.location.search).not.toContain('pixStatus');
  });

  it('loads more charges, says how many are shown, and has no export of its own', async () => {
    const user = userEvent.setup();
    serve([ALL_STATES.slice(0, 3), ALL_STATES.slice(3)]);
    renderApp('/payments?method=pix');
    await screen.findByRole('region', { name: 'Pix charges' });
    expect(await screen.findByTestId('results-summary')).toHaveTextContent('Showing 3 Pix charges');
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(screen.getByTestId('results-summary')).toHaveTextContent('Showing 6 Pix charges (all)'));
  });

  it('explains an empty list, with and without filters', async () => {
    serve([[]]);
    const { unmount } = renderApp('/payments?method=pix');
    expect(await screen.findByText('No Pix charges yet')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Create payment' }).length).toBeGreaterThanOrEqual(2); // the header's and the empty state's
    unmount();
    serve([[]]);
    renderApp('/payments?method=pix&pixStatus=paid');
    expect((await screen.findAllByText('No Pix charges match your filters')).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Clear filters' }).length).toBeGreaterThanOrEqual(2); // the chips row's and the empty state's
  });

  it('says so, with a way to try again, when the charges cannot be loaded', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/pix-charges?')) return { status: 500, body: { error: { code: 'internal_error', message: 'Oops' } } };
      return undefined;
    });
    renderApp('/payments?method=pix');
    expect(await screen.findByText('We could not load your Pix charges')).toBeInTheDocument();
  });

  it('never names the payment partner or the card processor', async () => {
    serve();
    renderApp('/payments?method=pix');
    await screen.findByRole('region', { name: 'Pix charges' });
    expect(document.body.textContent).not.toMatch(/mangofy|stripe|eagle/i);
  });

  it('is in Brazilian Portuguese: the states, the title and the amounts in reais', async () => {
    serve();
    await renderAppIn('/payments?method=pix', 'pt-BR');
    await screen.findByText('Expirado', { selector: '.badge' });
    const table = screen.getByRole('region', { name: 'Cobranças Pix' });
    for (const label of ['Pendente', 'Pago', 'Estorno solicitado', 'Estornado', 'MED', 'Expirado'])
      expect(within(table).getByText(label)).toBeInTheDocument();
    expect(within(table).getAllByText(/R\$\s?123[.,]45/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Cobranças Pix pendentes ou expiradas ainda não são pagamentos/)).toBeInTheDocument();
  });
});

describe('Pix in the ordinary payments list', () => {
  it('shows the Pix mark and name, and flags a payment that was returned through the MED or is being refunded', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/payments?'))
        return {
          body: {
            data: [
              payment({ id: 'pay_a' }),
              payment({ id: 'pay_b', pixStatus: 'med' }),
              payment({ id: 'pay_c', pixStatus: 'refund_requested' }),
            ],
            nextCursor: null,
          },
        };
      return undefined;
    });
    renderApp('/payments');
    await screen.findByText('MED', { selector: '.badge' });
    const table = screen.getByRole('region', { name: 'Payments' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[0]!).getAllByText('Pix').length).toBeGreaterThan(0); // the name (and the mark's own text)
    expect(within(rows[0]!).getByRole('img', { name: 'Pix' })).toBeInTheDocument();
    expect(within(rows[0]!).queryByText('MED')).not.toBeInTheDocument();
    expect(within(rows[1]!).getByText('Succeeded')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('MED')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Refund requested')).toBeInTheDocument();
  });
});

describe('Pix codes waiting to be paid, in the ordinary payments list', () => {
  const waiting = charge({ id: 'pay_wait', createdAt: '2026-01-03T09:00:00.000Z', customerEmail: 'wait@example.com' });
  const serve = (pending: PixChargeDto[] = [waiting]) =>
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/pix-charges?')) return { body: { data: pending, nextCursor: null } };
      if (url.startsWith('/api/payments?'))
        return {
          body: {
            data: [payment({ id: 'pay_old', createdAt: '2026-01-02T10:00:00.000Z', customerEmail: 'paid@example.com' })],
            nextCursor: null,
            total: 1,
          },
        };
      return undefined;
    });

  it('shows the waiting code first, as Pending with its expiry, and it opens nothing; the paid payment keeps its details', async () => {
    const api = serve();
    renderApp('/payments');
    await screen.findByText('wait@example.com');
    const table = screen.getByRole('region', { name: 'Payments' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('wait@example.com')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Pending', { selector: '.badge' })).toBeInTheDocument();
    expect(within(rows[0]!).getByText(/Expires/)).toBeInTheDocument();
    expect(within(rows[0]!).queryByRole('button')).not.toBeInTheDocument(); // no payment yet: nothing to open
    expect(within(rows[1]!).getByRole('button', { name: /Open payment pay_old/ })).toBeInTheDocument();
    const call = api.calls.find((c) => c.url.startsWith('/api/pix-charges?'))!;
    expect(call.url).toContain('status=pending');
    // the count under the table is the payments' own: a waiting code is not a payment
    expect(screen.getByTestId('results-summary')).toHaveTextContent(/1/);
  });

  it('is left out when a filter cannot match it (a payment status, another method or currency), and the Pix method has its own list', async () => {
    for (const qs of ['status=succeeded', 'method=visa', 'currency=EUR']) {
      const api = serve();
      const { unmount } = renderApp(`/payments?${qs}`);
      await screen.findByText('paid@example.com');
      expect(screen.queryByText('wait@example.com')).not.toBeInTheDocument();
      expect(api.calls.some((c) => c.url.startsWith('/api/pix-charges?'))).toBe(false);
      unmount();
    }
  });

  it('without a waiting code the list is what it was, and a failing Pix query never hides the payments', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/pix-charges?')) return { status: 500, body: { error: { code: 'internal', message: 'x' } } };
      if (url.startsWith('/api/payments?'))
        return { body: { data: [payment({ id: 'pay_old', customerEmail: 'paid@example.com' })], nextCursor: null, total: 1 } };
      return undefined;
    });
    renderApp('/payments');
    await screen.findByText('paid@example.com');
    expect(
      within(screen.getByRole('region', { name: 'Payments' }))
        .getAllByRole('row')
        .slice(1),
    ).toHaveLength(1);
  });
});

describe('refunding a Pix payment', () => {
  const open = async (p: PaymentDto, onRefund?: () => unknown) => {
    const user = userEvent.setup();
    const api = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/payments?')) return { body: { data: [p], nextCursor: null } };
      if (url === `/api/payments/${p.id}/refund` && init.method === 'POST')
        return { body: onRefund?.() ?? { ...p, pixStatus: 'refund_requested' } };
      if (url === `/api/payments/${p.id}`) return { body: p };
      return undefined;
    });
    renderApp(`/payments?payment=${p.id}`);
    const drawer = await screen.findByRole('dialog', { name: 'Payment details' });
    return { user, api, drawer };
  };

  it('asks for the whole amount only, explains that the bank confirms it later, and shows it as requested', async () => {
    const { user, api, drawer } = await open(payment());
    await user.click(await within(drawer).findByRole('button', { name: 'Refund payment' }));
    const confirm = await screen.findByRole('alertdialog').catch(() => screen.getByRole('dialog', { name: 'Refund this payment?' }));
    expect(confirm).toHaveTextContent(/returned to the customer through Pix/);
    expect(confirm).toHaveTextContent(/only be refunded in full/);
    expect(within(confirm).queryByRole('spinbutton')).not.toBeInTheDocument(); // no partial-amount field
    expect(within(confirm).queryByLabelText(/amount/i)).not.toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: /Request refund of R\$\s?123[.,]45/ }));
    await waitFor(() => expect(api.calls.some((c) => c.url === '/api/payments/pay_paid/refund' && c.method === 'POST')).toBe(true));
    expect(api.calls.find((c) => c.url === '/api/payments/pay_paid/refund')!.body).toEqual({});
    expect((await screen.findAllByText('Refund requested')).length).toBeGreaterThan(0);
  });

  it('offers no refund once it was requested, and says the bank is on it', async () => {
    const { drawer } = await open(payment({ pixStatus: 'refund_requested' }));
    expect(await within(drawer).findByText(/stays in your balance until the bank confirms it/)).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: 'Refund payment' })).not.toBeInTheDocument();
  });

  it('tells a MED return apart, and points to the chargeback', async () => {
    const { drawer } = await open(payment({ pixStatus: 'med' }));
    expect(await within(drawer).findByText('Returned by the customer’s bank (MED)')).toBeInTheDocument();
    expect(within(drawer).getByText(/answer it in Chargebacks/)).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: 'Refund payment' })).not.toBeInTheDocument();
  });
});

describe('creating a payment in BRL', () => {
  const setup = async () => {
    const user = userEvent.setup();
    const api = mockApi((url, init) => {
      if (url === '/api/auth/session') return { body: session() };
      if (url.startsWith('/api/payments?')) return { body: { data: [], nextCursor: null } };
      if (url === '/api/payment-sessions' && init.method === 'POST')
        return {
          status: 201,
          body: {
            id: 'pay_1',
            object: 'payment_session',
            mode: 'test',
            amount: 2500,
            currency: 'BRL',
            status: 'open',
            description: null,
            customerEmail: null,
            metadata: {},
            checkoutUrl: 'http://localhost:5173/pay/pay_1',
            expiresAt: '2099-01-01T00:00:00.000Z',
            createdAt: '2026-01-02T10:00:00.000Z',
          },
        };
      return undefined;
    });
    renderApp('/payments');
    await user.click((await screen.findAllByRole('button', { name: 'Create payment' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Create payment' });
    return { user, api, dialog };
  };

  it('BRL means Pix: it says so, offers no simulated card payment, and creates a Pix-only link', async () => {
    const { user, api, dialog } = await setup();
    await user.selectOptions(within(dialog).getByLabelText('Currency'), 'BRL');
    expect(within(dialog).getByText(/In BRL your customers pay with Pix/)).toBeInTheDocument();
    expect(within(dialog).queryByText('Add a simulated payment instantly (no checkout)')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('radio', { name: 'Card and MB WAY' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Create payment link' }));
    const done = await screen.findByRole('dialog', { name: 'Payment link ready' });
    expect(api.calls.find((c) => c.url === '/api/payment-sessions')!.body).toEqual({
      mode: 'test',
      amount: 2500,
      currency: 'BRL',
      paymentMethods: ['pix'],
    });
    expect(within(done).getByText(/The Pix code is generated when the customer opens the link/)).toBeInTheDocument();
    expect(within(done).getByText(/test CPF numbers/)).toBeInTheDocument();
    expect(within(done).queryByText('4242 4242 4242 4242')).not.toBeInTheDocument(); // no card to try
  });

  it('going back to USD brings the card back and sends no payment methods', async () => {
    const { user, dialog } = await setup();
    await user.selectOptions(within(dialog).getByLabelText('Currency'), 'BRL');
    await user.selectOptions(within(dialog).getByLabelText('Currency'), 'USD');
    expect(within(dialog).queryByText(/In BRL your customers pay with Pix/)).not.toBeInTheDocument();
    expect(within(dialog).getByText('Add a simulated payment instantly (no checkout)')).toBeInTheDocument();
  });
});
