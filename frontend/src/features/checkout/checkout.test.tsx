import { act, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SANDBOX_SCENARIOS, TEST_CARDS, type CheckoutPublicDto } from '@cashew/shared';
import { makeQueryClient } from '../../app/providers';
import { mockApi, renderApp } from '../../test/helpers';
import CompletePage from './CompletePage';
import { checkoutState, failureMessage, safeReturnUrl } from './api';
import { BRAND } from '@cashew/shared';

vi.setConfig({ testTimeout: 20000 });
configure({ asyncUtilTimeout: 6000 });

const stripe = vi.hoisted(() => ({
  loadStripe: vi.fn(),
  confirmPayment: vi.fn(),
  elementsProps: [] as Array<Record<string, unknown>>,
  paymentElementProps: [] as Array<Record<string, unknown>>,
  ready: true,
}));

vi.mock('@stripe/stripe-js/pure', () => ({ loadStripe: stripe.loadStripe }));
vi.mock('@stripe/react-stripe-js', async () => {
  const React = await import('react');
  return {
    Elements: ({ children, options }: { children: React.ReactNode; options: Record<string, unknown> }) => {
      stripe.elementsProps.push(options);
      return React.createElement('div', { 'data-testid': 'elements' }, children);
    },
    PaymentElement: ({ onReady, options }: { onReady?: () => void; options?: Record<string, unknown> }) => {
      stripe.paymentElementProps.push(options ?? {});
      React.useEffect(() => {
        if (stripe.ready) onReady?.();
      }, [onReady]);
      return React.createElement('div', { 'data-testid': 'payment-element' });
    },
    useStripe: () => ({ confirmPayment: stripe.confirmPayment }),
    useElements: () => ({ fake: 'elements' }),
  };
});

const checkout = (over: Partial<CheckoutPublicDto> = {}): CheckoutPublicDto => ({
  id: 'pay_1',
  mode: 'test',
  gateway: 'stripe',
  merchantName: 'Acme Coffee',
  amount: 2500,
  currency: 'USD',
  description: 'Order #1042',
  status: 'open',
  failureCode: null,
  publishableKey: 'pk_test_abc',
  clientSecret: 'pi_x_secret_y',
  returnUrl: null,
  expiresAt: '2099-01-01T00:00:00.000Z',
  testCards: null,
  paymentMethods: ['card'],
  mbway: null,
  mbwayTestNumbers: null,
  pix: null,
  pixTestDocuments: null,
  hasCustomerEmail: false,
  ...over,
});

const notFound = { status: 404, body: { error: { code: 'not_found', message: 'Not found.' } } };
const serve = (c: CheckoutPublicDto | 'missing', extra?: Parameters<typeof mockApi>[0]) =>
  mockApi((url, init) => {
    if (url === '/api/auth/session') return { status: 401, body: { error: { code: 'unauthorized', message: 'Sign in.' } } };
    if (url === '/api/checkout/pay_1') return c === 'missing' ? notFound : { body: c };
    return extra?.(url, init);
  });

beforeEach(() => {
  stripe.loadStripe.mockReset().mockResolvedValue({ fake: 'stripe' });
  stripe.confirmPayment.mockReset().mockResolvedValue({});
  stripe.elementsProps.length = 0;
  stripe.ready = true;
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('checkout helpers', () => {
  it('accepts only https and localhost return urls', () => {
    expect(safeReturnUrl('https://shop.example.com/thanks')).toBe('https://shop.example.com/thanks');
    expect(safeReturnUrl('http://localhost:3000/x')).toBe('http://localhost:3000/x');
    for (const bad of ['javascript:alert(1)', 'http://evil.example.com', 'data:text/html,hi', 'ftp://x.com', '', null, 'not a url'])
      expect(safeReturnUrl(bad)).toBeNull();
  });
  it('derives the page state from the session', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(checkoutState(checkout(), now)).toBe('ready');
    expect(checkoutState(checkout({ status: 'succeeded' }), now)).toBe('paid');
    expect(checkoutState(checkout({ expiresAt: '2025-12-31T00:00:00Z' }), now)).toBe('expired');
    expect(checkoutState(checkout({ status: 'failed', failureCode: 'card_declined' }), now)).toBe('retry');
    expect(checkoutState(checkout({ status: 'failed', clientSecret: null, publishableKey: null }), now)).toBe('failed');
    expect(checkoutState(checkout({ clientSecret: null, publishableKey: null }), now)).toBe('closed');
  });
  it('maps failure codes to human messages and never leaks raw codes', () => {
    expect(failureMessage('insufficient_funds')).toMatch(/insufficient funds/i);
    expect(failureMessage('some_new_code')).not.toContain('some_new_code');
    expect(failureMessage(null)).toMatch(/could not be completed/);
  });
});

describe('hosted checkout states', () => {
  it('shows a loading skeleton first', async () => {
    mockApi((url) => {
      if (url === '/api/auth/session') return { status: 401, body: { error: { code: 'unauthorized', message: 'x' } } };
      return undefined;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    );
    renderApp('/pay/pay_1');
    expect(await screen.findByLabelText('Loading checkout')).toHaveAttribute('aria-busy', 'true');
  });

  it('shows not found for an unknown id', async () => {
    serve('missing');
    renderApp('/pay/pay_1');
    expect(await screen.findByRole('heading', { name: 'Payment not found' })).toBeInTheDocument();
    expect(screen.queryByTestId('payment-element')).not.toBeInTheDocument();
  });

  it('shows expired', async () => {
    serve(checkout({ expiresAt: '2020-01-01T00:00:00.000Z' }));
    renderApp('/pay/pay_1');
    expect(await screen.findByRole('heading', { name: 'This payment link has expired' })).toBeInTheDocument();
    expect(screen.queryByTestId('payment-element')).not.toBeInTheDocument();
  });

  it('shows a success summary for an already paid session, with a safe merchant link', async () => {
    serve(checkout({ status: 'succeeded', returnUrl: 'https://shop.example.com/thanks', clientSecret: null, publishableKey: null }));
    renderApp('/pay/pay_1');
    expect(await screen.findByRole('heading', { name: 'Payment received' })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Return to merchant' });
    expect(link).toHaveAttribute('href', 'https://shop.example.com/thanks');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('does not render a merchant link for an unsafe return url', async () => {
    serve(checkout({ status: 'succeeded', returnUrl: 'javascript:alert(1)', clientSecret: null, publishableKey: null }));
    renderApp('/pay/pay_1');
    await screen.findByRole('heading', { name: 'Payment received' });
    expect(screen.queryByRole('link', { name: 'Return to merchant' })).not.toBeInTheDocument();
  });

  it('shows failed sessions that cannot be paid again with a human reason', async () => {
    serve(checkout({ status: 'failed', failureCode: 'insufficient_funds', clientSecret: null, publishableKey: null }));
    renderApp('/pay/pay_1');
    expect(await screen.findByRole('heading', { name: 'Payment failed' })).toBeInTheDocument();
    expect(screen.getByText(/insufficient funds/i)).toBeInTheDocument();
    expect(screen.queryByText('insufficient_funds')).not.toBeInTheDocument();
  });

  it('lets the customer try again when a failed session is still payable', async () => {
    serve(checkout({ status: 'failed', failureCode: 'card_declined' }));
    renderApp('/pay/pay_1');
    expect(await screen.findByText('Your last attempt failed')).toBeInTheDocument();
    expect(await screen.findByTestId('payment-element')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pay $25.00' })).toBeInTheDocument();
  });

  it('shows a closed session', async () => {
    serve(checkout({ clientSecret: null, publishableKey: null }));
    renderApp('/pay/pay_1');
    expect(await screen.findByRole('heading', { name: 'This payment is closed' })).toBeInTheDocument();
  });
});

describe('Stripe payment form', () => {
  it('loads Stripe.js with the publishable key and confirms with our return url', async () => {
    const user = userEvent.setup();
    serve(checkout({ publishableKey: 'pk_test_unique_key' }));
    renderApp('/pay/pay_1');
    expect(await screen.findByText('Acme Coffee')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('$25.00');
    expect(screen.getByText('Order #1042')).toBeInTheDocument();
    expect(screen.getByText('Secure, encrypted card payment · Cash.ew')).toBeInTheDocument();
    const pay = await screen.findByRole('button', { name: 'Pay $25.00' });
    await waitFor(() => expect(pay).toBeEnabled());
    expect(stripe.loadStripe).toHaveBeenCalledWith('pk_test_unique_key');
    const opts = stripe.elementsProps.at(-1) as { clientSecret: string; appearance: { variables: Record<string, string> } };
    expect(opts.clientSecret).toBe('pi_x_secret_y');
    expect(opts.appearance.variables.colorPrimary).toBe(BRAND.fill);
    expect(opts.appearance.variables.borderRadius).toBe('8px');
    await user.click(pay);
    expect(stripe.confirmPayment).toHaveBeenCalledTimes(1);
    expect(stripe.confirmPayment.mock.calls[0]![0].confirmParams.return_url).toBe(`${window.location.origin}/pay/pay_1/complete`);
  });

  it('lets the customer pay with Apple Pay or Google Pay where the browser offers them (card payments made with a wallet)', async () => {
    serve(checkout());
    renderApp('/pay/pay_1');
    await screen.findByRole('button', { name: 'Pay $25.00' });
    const opts = stripe.paymentElementProps.at(-1) as { wallets: Record<string, string>; paymentMethodOrder: string[] };
    expect(opts.wallets).toEqual({ applePay: 'auto', googlePay: 'auto' }); // not 'never': Stripe shows them only when the wallet and the domain allow it
    expect(opts.paymentMethodOrder).toEqual(['card']); // the card form stays first
  });

  it('uses the euro amount in the button', async () => {
    serve(checkout({ currency: 'EUR' }));
    renderApp('/pay/pay_1');
    expect(await screen.findByRole('button', { name: 'Pay €25.00' })).toBeInTheDocument();
  });

  it('keeps the button disabled until the Payment Element is ready', async () => {
    stripe.ready = false;
    serve(checkout());
    renderApp('/pay/pay_1');
    expect(await screen.findByRole('button', { name: 'Pay $25.00' })).toBeDisabled();
  });

  it('shows Stripe errors inline in a live region and blocks double submits', async () => {
    const user = userEvent.setup();
    let resolve!: (v: unknown) => void;
    stripe.confirmPayment.mockImplementation(() => new Promise((r) => (resolve = r)));
    serve(checkout());
    renderApp('/pay/pay_1');
    const pay = await screen.findByRole('button', { name: 'Pay $25.00' });
    await waitFor(() => expect(pay).toBeEnabled());
    await user.dblClick(pay);
    expect(stripe.confirmPayment).toHaveBeenCalledTimes(1);
    expect(pay).toHaveAttribute('aria-busy', 'true');
    await act(async () => resolve({ error: { message: 'Your card was declined.' } }));
    const msg = await screen.findByText('Your card was declined.');
    expect(msg.closest('[aria-live="assertive"]')).not.toBeNull();
    await waitFor(() => expect(pay).not.toHaveAttribute('aria-busy'));
  });

  it('explains when Stripe.js cannot be loaded', async () => {
    stripe.loadStripe.mockRejectedValue(new Error('blocked'));
    serve(checkout({ publishableKey: 'pk_test_blocked_key' }));
    renderApp('/pay/pay_1');
    expect(await screen.findByText('The secure payment form could not be loaded')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pay $25.00' })).not.toBeInTheDocument();
  });

  it('never renders a card input of its own', async () => {
    serve(checkout());
    const { container } = renderApp('/pay/pay_1');
    await screen.findByTestId('payment-element');
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(container.querySelector('input[autocomplete^="cc-"], input[name*="card" i]')).toBeNull();
  });
});

describe('test mode panel', () => {
  it('shows the banner and test cards with copy buttons, outcomes and guidance', async () => {
    const user = userEvent.setup();
    serve(checkout());
    renderApp('/pay/pay_1');
    expect(await screen.findByText('Test mode — no real money moves')).toBeInTheDocument();
    const panel = screen.getByRole('region', { name: 'Test cards' });
    for (const c of TEST_CARDS) {
      expect(within(panel).getByText(c.number)).toBeInTheDocument();
      expect(within(panel).getAllByText(c.outcome).length).toBeGreaterThan(0);
    }
    expect(within(panel).getByText('Any future date, e.g. 12/34')).toBeInTheDocument();
    expect(within(panel).getByText(/Any 3 digits/)).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Copy test card 4242 4242 4242 4242' }));
    expect(await navigator.clipboard.readText()).toBe('4242424242424242');
    expect(await within(panel).findByText('Copied to clipboard')).toBeInTheDocument();
  });

  it('is never shown in live mode', async () => {
    serve(checkout({ mode: 'live', publishableKey: 'pk_live_abc', testCards: null }));
    renderApp('/pay/pay_1');
    await screen.findByRole('button', { name: 'Pay $25.00' });
    expect(screen.queryByText(/Test mode/)).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Test cards' })).not.toBeInTheDocument();
    expect(screen.queryByText('4242 4242 4242 4242')).not.toBeInTheDocument();
  });
});

describe('sandbox gateway', () => {
  const sandbox = () => checkout({ gateway: 'sandbox', publishableKey: 'sandbox', clientSecret: 'sbx_x_secret_sandbox' });

  it('offers simulated scenarios instead of a card form', async () => {
    serve(sandbox());
    renderApp('/pay/pay_1');
    expect(await screen.findByText('Simulated checkout (card processing is not configured)')).toBeInTheDocument();
    expect(screen.queryByTestId('payment-element')).not.toBeInTheDocument();
    expect(stripe.loadStripe).not.toHaveBeenCalled();
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(SANDBOX_SCENARIOS.length);
    for (const name of ['Successful payment', 'Requires 3-D Secure', 'Declined: insufficient funds', 'Declined'])
      expect(screen.getByRole('radio', { name: new RegExp(`^${name}(?!:)`) })).toBeInTheDocument();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
  });

  it('posts the chosen scenario then goes to the complete page, which shows the server result', async () => {
    const user = userEvent.setup();
    const api = serve(sandbox(), (url, init) => {
      if (url === '/api/checkout/pay_1/sandbox-confirm' && init.method === 'POST') return { body: { status: 'failed' } };
      if (url === '/api/checkout/pay_1/status') return { body: { status: 'failed', failureCode: 'insufficient_funds', returnUrl: null } };
      return undefined;
    });
    renderApp('/pay/pay_1');
    await user.click(await screen.findByRole('radio', { name: /^Declined: insufficient funds/ }));
    await user.click(screen.getByRole('button', { name: 'Pay $25.00' }));
    expect(await screen.findByRole('heading', { name: 'Payment failed' })).toBeInTheDocument();
    expect(api.calls.find((c) => c.url.endsWith('/sandbox-confirm'))!.body).toEqual({ scenario: 'declined_funds' });
    expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', '/pay/pay_1');
  });

  it('shows an API error from the confirm call and stays on the page', async () => {
    const user = userEvent.setup();
    serve(sandbox(), (url) => {
      if (url.endsWith('/sandbox-confirm')) return { status: 409, body: { error: { code: 'conflict', message: 'Already paid.' } } };
      return undefined;
    });
    renderApp('/pay/pay_1');
    await user.click(await screen.findByRole('button', { name: 'Pay $25.00' }));
    expect(await screen.findByText('Already paid.')).toBeInTheDocument();
  });
});

describe('return page polling', () => {
  const renderComplete = (search = '') => {
    const router = createMemoryRouter([{ path: '/pay/:id/complete', element: <CompletePage /> }], {
      initialEntries: [`/pay/pay_1/complete${search}`],
    });
    return render(
      <QueryClientProvider client={makeQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
  };
  const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it('polls every 2 seconds until the payment succeeds', async () => {
    vi.useFakeTimers();
    let n = 0;
    const api = mockApi((url) => {
      if (url === '/api/checkout/pay_1') return { body: checkout({ returnUrl: 'https://shop.example.com/thanks' }) };
      if (url === '/api/checkout/pay_1/status') {
        n += 1;
        return { body: { status: n < 3 ? 'open' : 'succeeded', failureCode: null, returnUrl: 'https://shop.example.com/thanks' } };
      }
      return undefined;
    });
    renderComplete();
    await advance(10);
    expect(screen.getByText('Confirming your payment…')).toBeInTheDocument();
    const polls = () => api.calls.filter((c) => c.url.endsWith('/status')).length;
    expect(polls()).toBe(1);
    await advance(2000);
    expect(polls()).toBe(2);
    expect(screen.getByText('Confirming your payment…')).toBeInTheDocument();
    await advance(2000);
    expect(polls()).toBe(3);
    expect(screen.getByRole('heading', { name: 'Payment successful' })).toBeInTheDocument();
    expect(screen.getByText('$25.00')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Return to merchant' });
    expect(link).toHaveAttribute('href', 'https://shop.example.com/thanks');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await advance(10_000); // polling stopped
    expect(polls()).toBe(3);
  });

  it('shows "still processing" after about 60 seconds', async () => {
    vi.useFakeTimers();
    const api = mockApi((url) => {
      if (url === '/api/checkout/pay_1') return { body: checkout() };
      if (url === '/api/checkout/pay_1/status') return { body: { status: 'open', failureCode: null, returnUrl: null } };
      return undefined;
    });
    renderComplete();
    await advance(59_000);
    expect(screen.queryByText('Your payment is still processing')).not.toBeInTheDocument();
    await advance(2_000);
    expect(screen.getByRole('heading', { name: 'Your payment is still processing' })).toBeInTheDocument();
    expect(screen.getByText(/you will get a confirmation/i)).toBeInTheDocument();
    const count = api.calls.filter((c) => c.url.endsWith('/status')).length;
    await advance(20_000);
    expect(api.calls.filter((c) => c.url.endsWith('/status')).length).toBe(count);
  });

  it('shows a human failure message and a try-again link, ignoring redirect_status', async () => {
    vi.useFakeTimers();
    mockApi((url) => {
      if (url === '/api/checkout/pay_1') return { body: checkout() };
      if (url === '/api/checkout/pay_1/status') return { body: { status: 'failed', failureCode: 'card_declined', returnUrl: null } };
      return undefined;
    });
    renderComplete('?redirect_status=succeeded&payment_intent=pi_1');
    await advance(10);
    expect(screen.getByRole('heading', { name: 'Payment failed' })).toBeInTheDocument();
    expect(screen.getByText(/Your card was declined/)).toBeInTheDocument();
    expect(screen.queryByText('Payment successful')).not.toBeInTheDocument();
    await advance(10);
    expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', '/pay/pay_1');
  });

  it('does not offer "Try again" when the session can no longer be paid', async () => {
    vi.useFakeTimers();
    mockApi((url) => {
      if (url === '/api/checkout/pay_1')
        return { body: checkout({ status: 'failed', failureCode: 'card_declined', clientSecret: null, publishableKey: null }) };
      if (url === '/api/checkout/pay_1/status') return { body: { status: 'failed', failureCode: 'card_declined', returnUrl: null } };
      return undefined;
    });
    renderComplete();
    await advance(20);
    expect(screen.getByRole('heading', { name: 'Payment failed' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByText('Ask Acme Coffee for a new payment link.')).toBeInTheDocument();
  });

  it('keeps polling through a temporary network error', async () => {
    vi.useFakeTimers();
    let n = 0;
    mockApi((url) => {
      if (url === '/api/checkout/pay_1') return { body: checkout() };
      if (url === '/api/checkout/pay_1/status') {
        n += 1;
        if (n === 1) return { status: 500, body: { error: { code: 'internal_error', message: 'Oops' } } };
        return { body: { status: 'succeeded', failureCode: null, returnUrl: null } };
      }
      return undefined;
    });
    renderComplete();
    await advance(10);
    expect(screen.getByText('Confirming your payment…')).toBeInTheDocument();
    await advance(2000);
    expect(screen.getByRole('heading', { name: 'Payment successful' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Return to merchant' })).not.toBeInTheDocument();
  });
});
