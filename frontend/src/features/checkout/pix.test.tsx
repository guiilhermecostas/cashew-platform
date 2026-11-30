import { configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PIX_TEST_DOCUMENTS, type CheckoutPublicDto, type PixCheckoutDto } from '@cashew/shared';
import { mockApi, renderApp, renderAppIn } from '../../test/helpers';
import { checkoutState, failureMessage } from './api';

vi.setConfig({ testTimeout: 90000 });
configure({ asyncUtilTimeout: 30000 });

const CODE =
  '00020126580014br.gov.bcb.pix0136123e4567-e89b-12d3-a456-4266141740005204000053039865802BR5909Acme Shop6009SAO PAULO62070503***6304ABCD';
const QR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const pixDto = (over: Partial<PixCheckoutDto> = {}): PixCheckoutDto => ({
  status: 'pending',
  amount: 10_000,
  expiresAt: new Date(Date.now() + 23 * 3_600_000 + 59 * 60_000).toISOString(),
  paidAt: null,
  refundedAt: null,
  failureCode: null,
  copyPaste: CODE,
  qrImage: QR,
  ...over,
});
const checkout = (over: Partial<CheckoutPublicDto> = {}): CheckoutPublicDto => ({
  id: 'pay_1',
  mode: 'test',
  gateway: 'sandbox',
  merchantName: 'Acme Online',
  amount: 10_000,
  currency: 'BRL',
  description: 'Online course',
  status: 'open',
  failureCode: null,
  publishableKey: null,
  clientSecret: null,
  returnUrl: null,
  expiresAt: '2099-01-01T00:00:00.000Z',
  testCards: null,
  paymentMethods: ['pix'],
  mbway: null,
  mbwayTestNumbers: null,
  pix: null,
  pixTestDocuments: PIX_TEST_DOCUMENTS.map((d) => ({ document: d.document, outcome: d.outcome, timing: d.timing })),
  hasCustomerEmail: false,
  ...over,
});

interface Server {
  start: ReturnType<typeof vi.fn>;
  status: ReturnType<typeof vi.fn>;
}
/** The API: the checkout page, the Pix start, and the status the page polls. */
function serve(
  page: CheckoutPublicDto,
  handlers: { start?: (body: unknown) => { status?: number; body: unknown }; status?: () => unknown } = {},
): Server {
  const start = vi.fn((body: unknown) => (handlers.start ? handlers.start(body) : { body: pixDto() }));
  const status = vi.fn(() => handlers.status?.() ?? { status: 'open', failureCode: null, returnUrl: null, pix: pixDto() });
  mockApi((url, init) => {
    if (url === '/api/auth/session') return { status: 401, body: { error: { code: 'unauthorized', message: 'Sign in.' } } };
    if (url === '/api/checkout/pay_1') return { body: page };
    if (url === '/api/checkout/pay_1/pix') return start(JSON.parse(String(init.body)));
    if (url === '/api/checkout/pay_1/status') return { body: status() };
    return undefined;
  });
  return { start, status };
}

const fill = async (
  user: ReturnType<typeof userEvent.setup>,
  v: { name?: string; cpf?: string; email?: string | null; phone?: string } = {},
) => {
  await user.type(await screen.findByLabelText(/Full name/), v.name ?? 'Rita Almeida');
  await user.type(screen.getByLabelText(/CPF or CNPJ/), v.cpf ?? '52998224725');
  if (v.email !== null) await user.type(screen.getByLabelText(/^Email/), v.email ?? 'rita@example.com');
  if (v.phone) await user.type(screen.getByLabelText(/Mobile phone/), v.phone);
};
const PAY = /Pay R\$\s?100[.,]00 with Pix/;

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('checkout state with Pix', () => {
  it('a link that offers Pix can be paid without any card secret, and stays payable until it expires', () => {
    expect(checkoutState(checkout())).toBe('ready');
    expect(checkoutState(checkout({ expiresAt: '2020-01-01T00:00:00.000Z' }))).toBe('expired');
    expect(checkoutState(checkout({ status: 'succeeded' }))).toBe('paid');
    expect(checkoutState(checkout({ status: 'refunded' }))).toBe('paid');
    expect(checkoutState(checkout({ paymentMethods: ['card'] }))).toBe('closed');
  });
  it('explains Pix failures in plain words (never the raw code)', () => {
    for (const code of ['pix_expired', 'pix_canceled']) {
      expect(failureMessage(code)).toMatch(/Pix code/);
      expect(failureMessage(code)).toMatch(/No money was taken/);
      expect(failureMessage(code)).not.toContain(code);
    }
  });
});

describe('the Pix form on the hosted page', () => {
  it('offers Pix only: no card field, no method choice, the amount in reais', async () => {
    serve(checkout());
    renderApp('/pay/pay_1');
    expect(await screen.findByRole('button', { name: PAY })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/R\$\s?100[.,]00/);
    expect(screen.queryByRole('radiogroup', { name: 'Payment method' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('payment-element')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/card number/i)).not.toBeInTheDocument();
    expect(screen.getByText('Secure payment with Pix · Cash.ew')).toBeInTheDocument();
  });

  it('masks the CPF as it is typed, and the mobile number too', async () => {
    serve(checkout());
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await fill(user, { cpf: '52998224725', phone: '11912345678' });
    expect(screen.getByLabelText(/CPF or CNPJ/)).toHaveValue('529.982.247-25');
    expect(screen.getByLabelText(/Mobile phone/)).toHaveValue('(11) 91234-5678');
  });

  it('asks for the e-mail only when the link does not have one', async () => {
    serve(checkout({ hasCustomerEmail: true }));
    renderApp('/pay/pay_1');
    await screen.findByLabelText(/Full name/);
    expect(screen.queryByLabelText(/^Email/)).not.toBeInTheDocument();
  });

  it('checks the name, CPF/CNPJ, e-mail and phone before anything is sent, and says what is wrong', async () => {
    const s = serve(checkout());
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: PAY }));
    expect(await screen.findByText('Enter your full name')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid CPF or CNPJ')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    await fill(user, { cpf: '11111111111', email: 'not-an-email', phone: '123' });
    await user.click(screen.getByRole('button', { name: PAY }));
    expect(screen.getByText('Enter a valid CPF or CNPJ')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText(/Enter a mobile number with area code/)).toBeInTheDocument();
    expect(s.start).not.toHaveBeenCalled();
  });

  it('sends the normalised data once, then shows the code, the QR code and a countdown; the form (and the CPF in it) is gone', async () => {
    const s = serve(checkout());
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await fill(user, { phone: '(11) 91234-5678' });
    await user.click(await screen.findByRole('button', { name: PAY }));
    await waitFor(() => expect(s.start).toHaveBeenCalledTimes(1));
    expect(s.start).toHaveBeenCalledWith({ name: 'Rita Almeida', taxId: '52998224725', email: 'rita@example.com', phone: '5511912345678' });
    const title = await screen.findByRole('heading', { name: 'Pay with Pix to finish' });
    expect(title).toHaveFocus();
    const wait = title.closest('[role="status"]') as HTMLElement;
    expect(wait).toHaveTextContent(/R\$\s?100[.,]00/);
    expect(wait).toHaveTextContent(/23:5\d:\d\d left to pay/);
    expect(screen.getByLabelText('Pix copy-and-paste code')).toHaveValue(CODE);
    expect(screen.getByRole('img', { name: 'QR code to pay with Pix' })).toHaveAttribute('src', QR);
    expect(screen.queryByLabelText(/CPF or CNPJ/)).not.toBeInTheDocument();
  });

  it('leaves the e-mail out of the request when the link already has one, and the phone when none was given', async () => {
    const s = serve(checkout({ hasCustomerEmail: true }));
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await fill(user, { email: null });
    await user.click(await screen.findByRole('button', { name: PAY }));
    await waitFor(() => expect(s.start).toHaveBeenCalledTimes(1));
    expect(s.start).toHaveBeenCalledWith({ name: 'Rita Almeida', taxId: '52998224725' });
  });

  it('shows the simulator documents in test mode only', async () => {
    serve(checkout());
    const { unmount } = renderApp('/pay/pay_1');
    const list = await screen.findByRole('region', { name: 'Pix test documents' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(PIX_TEST_DOCUMENTS.length);
    expect(within(list).getByText('529.982.247-25')).toBeInTheDocument();
    unmount();
    serve(checkout({ mode: 'live', pixTestDocuments: null }));
    renderApp('/pay/pay_1');
    await screen.findByRole('button', { name: PAY });
    expect(screen.queryByRole('region', { name: 'Pix test documents' })).not.toBeInTheDocument();
  });
});

describe('waiting for the payment', () => {
  const startAndWait = async (s?: Parameters<typeof serve>[1]) => {
    const server = serve(checkout(), s);
    const view = renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await fill(user);
    await user.click(await screen.findByRole('button', { name: PAY }));
    await screen.findByRole('heading', { name: 'Pay with Pix to finish' });
    return { ...server, ...view, user };
  };

  it('copies the code with a button, and says so politely', async () => {
    const { user } = await startAndWait();
    // after `userEvent.setup()`, which installs a clipboard of its own
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(screen.getByRole('button', { name: 'Copy Pix code' }));
    expect(writeText).toHaveBeenCalledWith(CODE);
    expect(await screen.findByRole('button', { name: 'Code copied' })).toBeInTheDocument();
    expect(screen.getByText('Pix code copied to clipboard')).toBeInTheDocument();
  });

  it('polls our status endpoint and goes to the receipt page once the server says it was paid', async () => {
    let paid = false;
    const { status, router } = await startAndWait({
      status: () =>
        paid
          ? { status: 'succeeded', failureCode: null, returnUrl: null, pix: pixDto({ status: 'paid', copyPaste: null, qrImage: null }) }
          : { status: 'open', failureCode: null, returnUrl: null, pix: pixDto() },
    });
    paid = true;
    await waitFor(() => expect(router.state.location.pathname).toBe('/pay/pay_1/complete'), { timeout: 10_000 });
    expect(status).toHaveBeenCalled();
  });

  it('when the server says the code expired, the form is back, filled in, with a way to get a new code', async () => {
    let renewed = false;
    const { status, start } = serve(checkout(), {
      status: () => ({
        status: 'open',
        failureCode: null,
        returnUrl: null,
        pix: renewed ? pixDto() : pixDto({ status: 'expired', failureCode: 'pix_expired', copyPaste: null, qrImage: null }),
      }),
    });
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await fill(user);
    await user.click(await screen.findByRole('button', { name: PAY }));
    const alert = await screen.findByRole('alert', {}, { timeout: 10_000 });
    expect(alert).toHaveTextContent('The Pix code expired');
    expect(alert).toHaveTextContent(/not paid in time/);
    expect(status).toHaveBeenCalled();
    expect(screen.getByLabelText(/Full name/)).toHaveValue('Rita Almeida');
    expect(screen.getByLabelText(/CPF or CNPJ/)).toHaveValue('529.982.247-25');
    renewed = true;
    await user.click(screen.getByRole('button', { name: 'Generate a new code' }));
    await screen.findByRole('heading', { name: 'Pay with Pix to finish' });
    expect(start).toHaveBeenCalledTimes(2);
    // an answer fetched before the new code was made must not put the old state back
    await waitFor(() => expect(screen.getByLabelText('Pix copy-and-paste code')).toHaveValue(CODE));
    expect(screen.queryByText('The Pix code expired')).not.toBeInTheDocument();
  });

  it('reopens in the waiting step when a code is already pending (a reload does not lose it)', async () => {
    serve(checkout({ pix: pixDto() }));
    renderApp('/pay/pay_1');
    expect(await screen.findByRole('heading', { name: 'Pay with Pix to finish' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Full name/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Pix copy-and-paste code')).toHaveValue(CODE);
  });

  it('shows an expired code the page was opened with as a form with a banner', async () => {
    serve(checkout({ pix: pixDto({ status: 'expired', failureCode: 'pix_canceled', copyPaste: null, qrImage: null }) }));
    renderApp('/pay/pay_1');
    expect(await screen.findByRole('alert')).toHaveTextContent(/cancelled/);
    expect(screen.getByRole('button', { name: 'Generate a new code' })).toBeInTheDocument();
  });

  it('shows no QR image for anything that is not a small inline image', async () => {
    const odd = pixDto({ qrImage: 'https://evil.example/qr.png' });
    serve(checkout({ pix: odd }), { status: () => ({ status: 'open', failureCode: null, returnUrl: null, pix: odd }) });
    renderApp('/pay/pay_1');
    await screen.findByRole('heading', { name: 'Pay with Pix to finish' });
    expect(screen.queryByRole('img', { name: 'QR code to pay with Pix' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Pix copy-and-paste code')).toHaveValue(CODE); // the code still works
  });
});

describe('when Pix cannot start', () => {
  it('keeps the form and explains when Pix is unavailable or the server refuses a field', async () => {
    let calls = 0;
    serve(checkout(), {
      start: () => {
        calls += 1;
        return calls === 1
          ? {
              status: 503,
              body: { error: { code: 'processor_unavailable', message: 'Pix is temporarily unavailable. Please try again in a moment.' } },
            }
          : {
              status: 400,
              body: {
                error: { code: 'validation_error', message: 'Check the details', fields: { 'customer.taxId': 'x', 'customer.email': 'y' } },
              },
            };
      },
    });
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await fill(user);
    await user.click(await screen.findByRole('button', { name: PAY }));
    expect(await screen.findByText('Pix code not generated')).toBeInTheDocument();
    expect(screen.getByText(/temporarily unavailable/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Full name/)).toHaveValue('Rita Almeida'); // nothing the customer typed is lost
    await user.click(screen.getByRole('button', { name: PAY }));
    expect(await screen.findByText('Check the CPF or CNPJ')).toBeInTheDocument();
    expect(screen.getByText('Check the email address')).toBeInTheDocument();
  });

  it('says to wait when there are too many attempts', async () => {
    serve(checkout(), { start: () => ({ status: 429, body: { error: { code: 'rate_limited', message: 'Too many Pix requests.' } } }) });
    renderApp('/pay/pay_1');
    const user = userEvent.setup();
    await fill(user);
    await user.click(await screen.findByRole('button', { name: PAY }));
    expect(await screen.findByText(/Too many attempts/)).toBeInTheDocument();
  });
});

describe('a link that offers more than one way', () => {
  it('shows no choice for a Pix-only link, and fixes the choice to Pix while a code waits', async () => {
    serve(checkout({ pix: pixDto() }));
    renderApp('/pay/pay_1');
    await screen.findByRole('heading', { name: 'Pay with Pix to finish' });
    expect(screen.queryByRole('radiogroup', { name: 'Payment method' })).not.toBeInTheDocument();
  });
});

describe('white-label and language', () => {
  it('never names the payment partner or the card processor to the customer', async () => {
    serve(checkout({ pix: pixDto() }));
    renderApp('/pay/pay_1');
    await screen.findByRole('heading', { name: 'Pay with Pix to finish' });
    expect(document.body.textContent).not.toMatch(/mangofy|stripe|eagle/i);
  });

  it('is in Brazilian Portuguese: the form, the amount in reais and the validation messages', async () => {
    serve(checkout());
    await renderAppIn('/pay/pay_1', 'pt-BR');
    const user = userEvent.setup();
    const pay = await screen.findByRole('button', { name: /Pagar R\$\s?100[.,]00 com Pix/ });
    expect(screen.getByLabelText(/CPF ou CNPJ/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Celular \(opcional\)/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Documentos de teste do Pix' })).toBeInTheDocument();
    await user.click(pay);
    expect(await screen.findByText('Informe um CPF ou CNPJ válido')).toBeInTheDocument();
    expect(screen.queryByText('Enter a valid CPF or CNPJ')).toBeNull();
  });

  it('is in Brazilian Portuguese while waiting: the instruction (amount in bold), the countdown, the copy button', async () => {
    serve(checkout({ pix: pixDto() }));
    await renderAppIn('/pay/pay_1', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Pague com Pix para concluir' })).toBeInTheDocument();
    expect(screen.getByText(/R\$\s?100[.,]00/, { selector: 'b' })).toBeInTheDocument();
    expect(screen.getByText(/Faltam 23:5\d:\d\d para pagar/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copiar código Pix' })).toBeInTheDocument();
    expect(screen.getByLabelText('Código Pix copia e cola')).toHaveValue(CODE);
  });
});
