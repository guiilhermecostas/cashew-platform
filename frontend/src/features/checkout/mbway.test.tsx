import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MBWAY_TEST_NUMBERS, type CheckoutPublicDto, type MbwayDto } from '@cashew/shared';
import { mockApi, renderApp } from '../../test/helpers';
import { checkoutState, failureMessage } from './api';
import { clock } from './MbwayPanel';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

const mbwayDto = (over: Partial<MbwayDto> = {}): MbwayDto => ({
  status: 'awaiting_approval',
  phone: '+351 91•••••78',
  amount: 10_000,
  vat: { rate: 0.23, amount: 2300 },
  totalAmount: 12_300,
  expiresAt: new Date(Date.now() + 4 * 60_000).toISOString(),
  failureCode: null,
  ...over,
});
const checkout = (over: Partial<CheckoutPublicDto> = {}): CheckoutPublicDto => ({
  id: 'pay_1',
  mode: 'test',
  gateway: 'sandbox',
  merchantName: 'Acme Online',
  amount: 10_000,
  currency: 'EUR',
  description: 'Online course',
  status: 'open',
  failureCode: null,
  publishableKey: null,
  clientSecret: null,
  returnUrl: null,
  expiresAt: '2099-01-01T00:00:00.000Z',
  testCards: null,
  paymentMethods: ['mbway'],
  mbway: null,
  mbwayTestNumbers: MBWAY_TEST_NUMBERS.map((n) => ({ phone: n.phone, outcome: n.outcome, timing: n.timing })),
  pix: null,
  pixTestDocuments: null,
  hasCustomerEmail: false,
  ...over,
});

interface Server {
  page: CheckoutPublicDto;
  start: ReturnType<typeof vi.fn>;
  status: ReturnType<typeof vi.fn>;
}
/** The API: the checkout page, the MB WAY start, and the status the page polls. */
function serve(
  page: CheckoutPublicDto,
  handlers: { start?: (body: unknown) => { status?: number; body: unknown }; status?: () => unknown } = {},
): Server {
  const start = vi.fn((body: unknown) =>
    handlers.start ? handlers.start(body) : { body: { status: 'open', failureCode: null, returnUrl: null, mbway: mbwayDto() } },
  );
  const status = vi.fn(() => handlers.status?.() ?? { status: 'open', failureCode: null, returnUrl: null, mbway: mbwayDto() });
  mockApi((url, init) => {
    if (url === '/api/auth/session') return { status: 401, body: { error: { code: 'unauthorized', message: 'Sign in.' } } };
    if (url === '/api/checkout/pay_1') return { body: page };
    if (url === '/api/checkout/pay_1/mbway') return start(JSON.parse(String(init.body)));
    if (url === '/api/checkout/pay_1/status') return { body: status() };
    if (url === '/api/checkout/pay_1/sandbox-confirm') return { body: { status: 'succeeded', failureCode: null, returnUrl: null } };
    return undefined;
  });
  return { page, start, status };
}

const fill = async (user: ReturnType<typeof userEvent.setup>, v: { name?: string; phone?: string; nif?: string } = {}) => {
  await user.type(await screen.findByLabelText(/Full name/), v.name ?? 'Rita Almeida');
  await user.type(screen.getByLabelText(/MB WAY phone number/), v.phone ?? '912 345 678');
  await user.type(screen.getByLabelText(/NIF/), v.nif ?? '123 456 789');
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('checkout state with MB WAY', () => {
  it('a link that offers MB WAY can be paid without any card secret, and stays payable after a failed attempt', () => {
    expect(checkoutState(checkout())).toBe('ready');
    expect(checkoutState(checkout({ status: 'failed', failureCode: 'mbway_declined' }))).toBe('retry');
    expect(checkoutState(checkout({ expiresAt: '2020-01-01T00:00:00.000Z' }))).toBe('expired');
    expect(checkoutState(checkout({ status: 'succeeded' }))).toBe('paid');
    expect(checkoutState(checkout({ paymentMethods: ['card'] }))).toBe('closed'); // a card link without keys is still closed
  });
  it('explains MB WAY failures in plain words (never the raw code)', () => {
    for (const code of ['mbway_declined', 'mbway_rejected', 'mbway_expired']) {
      expect(failureMessage(code)).toMatch(/MB WAY/);
      expect(failureMessage(code)).not.toContain(code);
    }
  });
  it('formats the countdown as m:ss', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(59)).toBe('0:59');
    expect(clock(125)).toBe('2:05');
  });
});

describe('the MB WAY form on the hosted page', () => {
  it('shows what the customer pays: amount, 23% VAT and the total, with no card field', async () => {
    serve(checkout());
    renderApp('/pay/pay_1');
    const breakdown = await screen.findByRole('group', { name: 'What you pay' }).catch(() => screen.getByLabelText('What you pay'));
    expect(within(breakdown).getByText('€100.00')).toBeInTheDocument();
    expect(within(breakdown).getByText('€23.00')).toBeInTheDocument();
    expect(within(breakdown).getByText('€123.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pay €123.00 with MB WAY' })).toBeInTheDocument();
    expect(screen.queryByTestId('payment-element')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/card number/i)).not.toBeInTheDocument();
    // white-label: the payment partner is never named to a customer
    expect(document.body.textContent).not.toMatch(/eagle/i);
  });

  it('shows the simulator numbers in test mode only', async () => {
    serve(checkout());
    const { unmount } = renderApp('/pay/pay_1');
    const list = await screen.findByRole('region', { name: 'MB WAY test numbers' });
    for (const n of MBWAY_TEST_NUMBERS) expect(within(list).getByText(n.phone)).toBeInTheDocument();
    unmount();
    serve(checkout({ mode: 'live', mbwayTestNumbers: null }));
    renderApp('/pay/pay_1');
    await screen.findByRole('button', { name: /Pay €123.00 with MB WAY/ });
    expect(screen.queryByRole('region', { name: 'MB WAY test numbers' })).not.toBeInTheDocument();
  });

  it('checks the name, phone and NIF before anything is sent, and says what is wrong', async () => {
    const s = serve(checkout());
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Pay €123.00/ }));
    expect(await screen.findByText('Enter your full name')).toBeInTheDocument();
    expect(screen.getByText(/Enter a Portuguese mobile number/)).toBeInTheDocument();
    expect(screen.getByText('Enter a valid NIF (9 digits)')).toBeInTheDocument();
    await fill(user, { phone: '812345678', nif: '123456780' });
    await user.click(screen.getByRole('button', { name: /Pay €123.00/ }));
    expect(screen.getByText(/Enter a Portuguese mobile number/)).toBeInTheDocument();
    expect(screen.getByText('Enter a valid NIF (9 digits)')).toBeInTheDocument();
    expect(s.start).not.toHaveBeenCalled();
  });

  it('sends the normalised phone and NIF once, then waits for approval with the amount, the masked phone and a countdown', async () => {
    const s = serve(checkout());
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await fill(user, { nif: 'PT 123 456 789' });
    await user.click(await screen.findByRole('button', { name: /Pay €123.00/ }));
    await waitFor(() => expect(s.start).toHaveBeenCalledTimes(1));
    expect(s.start).toHaveBeenCalledWith({ name: 'Rita Almeida', phone: '+351912345678', taxId: '123456789' });
    const title = await screen.findByRole('heading', { name: 'Approve the payment in your MB WAY app' });
    expect(title).toHaveFocus();
    const wait = title.closest('[role="status"]') as HTMLElement;
    expect(wait).toHaveTextContent('+351 91•••••78');
    expect(wait).toHaveTextContent('€123.00');
    expect(wait).toHaveTextContent(/\d:\d\d left to approve/);
    expect(screen.queryByLabelText(/NIF/)).not.toBeInTheDocument(); // the form (and the NIF typed in it) is gone
  });

  it('polls our status endpoint and goes to the receipt page once the server says the payment succeeded', async () => {
    let paid = false;
    const s = serve(checkout(), {
      status: () =>
        paid
          ? { status: 'succeeded', failureCode: null, returnUrl: null, mbway: mbwayDto({ status: 'succeeded' }) }
          : { status: 'open', failureCode: null, returnUrl: null, mbway: mbwayDto() },
    });
    const { router } = renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await fill(user);
    await user.click(await screen.findByRole('button', { name: /Pay €123.00/ }));
    await screen.findByRole('heading', { name: 'Approve the payment in your MB WAY app' });
    paid = true;
    await waitFor(() => expect(router.state.location.pathname).toBe('/pay/pay_1/complete'), { timeout: 10_000 });
    expect(s.status).toHaveBeenCalled();
  });

  it('shows a decline in plain words and offers a new attempt', async () => {
    serve(checkout(), {
      start: () => ({ body: { status: 'open', failureCode: null, returnUrl: null, mbway: mbwayDto() } }),
      status: () => ({
        status: 'failed',
        failureCode: 'mbway_declined',
        returnUrl: null,
        mbway: mbwayDto({ status: 'failed', failureCode: 'mbway_declined' }),
      }),
    });
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await fill(user);
    await user.click(await screen.findByRole('button', { name: /Pay €123.00/ }));
    const alert = await screen.findByRole('alert', {}, { timeout: 10_000 });
    expect(alert).toHaveTextContent(/declined/);
    expect(alert).toHaveTextContent(/No money was taken/);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Full name/)).toBeInTheDocument(); // the form is back
  });

  it('shows an expired request and one that MB WAY or the bank rejected', async () => {
    for (const [code, status, text] of [
      ['mbway_expired', 'expired', /did not approve in time/],
      ['mbway_rejected', 'failed', /did not authorise/],
    ] as const) {
      serve(checkout({ status: 'failed', failureCode: code, mbway: mbwayDto({ status, failureCode: code }) }));
      const { unmount } = renderApp('/pay/pay_1');
      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      unmount();
    }
  });

  it('keeps the form and explains when MB WAY is unavailable or the server refuses the phone or NIF', async () => {
    let calls = 0;
    serve(checkout(), {
      start: () => {
        calls += 1;
        return calls === 1
          ? {
              status: 503,
              body: {
                error: { code: 'processor_unavailable', message: 'MB WAY is temporarily unavailable. Please try again in a moment.' },
              },
            }
          : {
              status: 400,
              body: {
                error: {
                  code: 'mbway_tax_id_invalid',
                  message: 'Enter a valid Portuguese NIF (9 digits)',
                  fields: { 'customer.taxId': 'x' },
                },
              },
            };
      },
    });
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await fill(user);
    await user.click(await screen.findByRole('button', { name: /Pay €123.00/ }));
    expect(await screen.findByText('MB WAY payment not started')).toBeInTheDocument();
    expect(screen.getByText(/temporarily unavailable/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Full name/)).toHaveValue('Rita Almeida'); // nothing the customer typed is lost
    await user.clear(screen.getByLabelText(/NIF/));
    await user.type(screen.getByLabelText(/NIF/), '123456789');
    await user.click(screen.getByRole('button', { name: /Pay €123.00/ }));
    expect(await screen.findByText('Check the NIF')).toBeInTheDocument();
  });

  it('while the customer is being asked, the page reopens in the waiting step (a reload does not lose it)', async () => {
    serve(checkout({ mbway: mbwayDto() }));
    renderApp('/pay/pay_1');
    expect(await screen.findByRole('heading', { name: 'Approve the payment in your MB WAY app' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Full name/)).not.toBeInTheDocument();
  });
});

describe('a link that offers the card and MB WAY', () => {
  const both = () =>
    checkout({
      paymentMethods: ['card', 'mbway'],
      gateway: 'sandbox',
      clientSecret: 'sbx_secret',
      publishableKey: 'sandbox',
      testCards: null,
    });
  it('lets the customer choose, with the card first, and switches to the MB WAY form', async () => {
    serve(both());
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    const choice = await screen.findByRole('radiogroup', { name: 'Payment method' });
    expect(within(choice).getByRole('radio', { name: 'Card' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByLabelText(/Full name/)).not.toBeInTheDocument();
    await user.click(within(choice).getByRole('radio', { name: 'MB WAY' }));
    expect(await screen.findByLabelText(/MB WAY phone number/)).toBeInTheDocument();
    await user.click(within(choice).getByRole('radio', { name: 'Card' }));
    expect(screen.queryByLabelText(/Full name/)).not.toBeInTheDocument();
  });
  it('shows no choice for a card-only link, which looks exactly as before', async () => {
    serve(
      checkout({
        paymentMethods: ['card'],
        gateway: 'sandbox',
        clientSecret: 'sbx_secret',
        publishableKey: 'sandbox',
        mbwayTestNumbers: null,
      }),
    );
    renderApp('/pay/pay_1');
    await screen.findByRole('button', { name: /^Pay / });
    expect(screen.queryByRole('radiogroup', { name: 'Payment method' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/MB WAY phone number/)).not.toBeInTheDocument();
  });
  it('fixes the choice to MB WAY while the customer is being asked', async () => {
    serve({ ...both(), mbway: mbwayDto() });
    renderApp('/pay/pay_1');
    await screen.findByRole('heading', { name: 'Approve the payment in your MB WAY app' });
    expect(screen.queryByRole('radiogroup', { name: 'Payment method' })).not.toBeInTheDocument();
  });
});

describe('the thank-you page', () => {
  const done = { status: 'succeeded', failureCode: null, returnUrl: null };
  const serveDone = (page: CheckoutPublicDto) => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { status: 401, body: { error: { code: 'unauthorized', message: 'Sign in.' } } };
      if (url === '/api/checkout/pay_1') return { body: page };
      if (url === '/api/checkout/pay_1/status') return { body: done };
      return undefined;
    });
  };

  it('says what the customer was actually charged for MB WAY: the base amount plus the VAT', async () => {
    serveDone(checkout({ status: 'succeeded', mbway: mbwayDto({ status: 'succeeded' }) }));
    renderApp('/pay/pay_1/complete');
    expect(await screen.findByRole('heading', { name: 'Payment successful' })).toBeInTheDocument();
    const body = document.querySelector('.checkout-notice')!;
    expect(body).toHaveTextContent('€123.00 (including €23.00 VAT) was paid to Acme Online.');
    expect(body).not.toHaveTextContent('€100.00 (including');
  });

  it('keeps the plain amount for a card payment, and when the last MB WAY attempt did not succeed', async () => {
    serveDone(
      checkout({
        status: 'succeeded',
        paymentMethods: ['card', 'mbway'],
        mbway: mbwayDto({ status: 'failed', failureCode: 'mbway_declined' }),
      }),
    );
    renderApp('/pay/pay_1/complete');
    expect(await screen.findByRole('heading', { name: 'Payment successful' })).toBeInTheDocument();
    const body = document.querySelector('.checkout-notice')!;
    expect(body).toHaveTextContent('€100.00 was paid to Acme Online.');
    expect(body).not.toHaveTextContent('VAT');
  });
});
