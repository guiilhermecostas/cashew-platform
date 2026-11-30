import { configure, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MBWAY_TEST_NUMBERS, SANDBOX_SCENARIOS, type CheckoutPublicDto, type MbwayDto } from '@cashew/shared';
import { mockApi, renderAppIn } from '../../test/helpers';
import { failureMessage } from './api';

vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

/** The hosted checkout, which CUSTOMERS see, in Brazilian Portuguese: words, money and the MB WAY flow. */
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
const page = (over: Partial<CheckoutPublicDto> = {}): CheckoutPublicDto => ({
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
  paymentMethods: ['card', 'mbway'],
  mbway: null,
  mbwayTestNumbers: MBWAY_TEST_NUMBERS.map((n) => ({ phone: n.phone, outcome: n.outcome, timing: n.timing })),
  pix: null,
  pixTestDocuments: null,
  hasCustomerEmail: false,
  ...over,
});
function serve(p: CheckoutPublicDto, status: unknown = { status: 'open', failureCode: null, returnUrl: null, mbway: null }) {
  mockApi((url) => {
    if (url === '/api/auth/session') return { status: 401, body: { error: { code: 'unauthorized', message: 'Sign in.' } } };
    if (url === '/api/checkout/pay_1') return { body: p };
    if (url === '/api/checkout/pay_1/status') return { body: status };
    return undefined;
  });
}
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('the hosted checkout in Portuguese', () => {
  it('the card (simulated) form: the amount in Brazilian-Portuguese format, the scenarios and the button', async () => {
    serve(page({ paymentMethods: ['card'], publishableKey: 'pk_test_x', clientSecret: 'cs_test_x' }));
    await renderAppIn('/pay/pay_1', 'pt-BR');
    expect(await screen.findByText('Acme Online')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/€\s?100,00/); // comma decimals, the currency code kept
    expect(screen.getByText('Modo de teste — nenhum dinheiro real é movimentado')).toBeInTheDocument();
    expect(screen.getByText('Resultado simulado')).toBeInTheDocument();
    expect(screen.getByText('Pagamento aprovado')).toBeInTheDocument();
    expect(screen.getByText('Recusado: saldo insuficiente')).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(SANDBOX_SCENARIOS.length);
    expect(screen.getByRole('button', { name: /^Pagar €\s?100,00$/ })).toBeInTheDocument();
    for (const english of ['Simulated outcome', 'Successful payment', 'Test mode — no real money moves'])
      expect(screen.queryByText(english)).toBeNull();
  });

  it('both methods: the choice is in Portuguese, and MB WAY shows what the customer pays with the VAT line named in Portuguese', async () => {
    serve(page());
    await renderAppIn('/pay/pay_1', 'pt-BR');
    const choice = await screen
      .findByRole('radiogroup', { name: 'Forma de pagamento' })
      .catch(() => screen.getByLabelText('Forma de pagamento'));
    expect(within(choice).getByText('Cartão')).toBeInTheDocument();
    await userEvent.click(within(choice).getByText('MB WAY'));
    const breakdown = await screen.findByLabelText('O que você paga');
    expect(within(breakdown).getByText('Valor')).toBeInTheDocument();
    expect(within(breakdown).getByText('IVA (23%)')).toBeInTheDocument();
    expect(within(breakdown).getByText('Total a pagar')).toBeInTheDocument();
    expect(within(breakdown).getByText(/€\s?123,00/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Nome completo/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Telefone do MB WAY/)).toBeInTheDocument();
    expect(screen.getByLabelText(/NIF \(número fiscal\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Pagar €\s?123,00 com MB WAY$/ })).toBeInTheDocument();
    // the simulator numbers (test mode): the explanations are translated, the numbers and the codes are not
    const list = screen.getByRole('region', { name: 'Números de teste do MB WAY' });
    expect(within(list).getByText('O cliente aprova: o pagamento é aprovado')).toBeInTheDocument();
    expect(within(list).getByText('O cliente recusa: failed, mbway_declined')).toBeInTheDocument();
    expect(within(list).getByText(MBWAY_TEST_NUMBERS[0]!.phone)).toBeInTheDocument();
  });

  it('checks the name, phone and NIF before anything is sent, in Portuguese', async () => {
    serve(page({ paymentMethods: ['mbway'] }));
    await renderAppIn('/pay/pay_1', 'pt-BR');
    await userEvent.click(await screen.findByRole('button', { name: /Pagar/ }));
    expect(await screen.findByText('Digite seu nome completo')).toBeInTheDocument();
    expect(screen.getByText(/Digite um celular português/)).toBeInTheDocument();
    expect(screen.getByText('Digite um NIF válido (9 dígitos)')).toBeInTheDocument();
    expect(screen.queryByText('Enter your full name')).toBeNull();
  });

  it('while the customer approves in the app: the instruction, the countdown and the amount (with the bold phone) are in Portuguese', async () => {
    serve(page({ paymentMethods: ['mbway'], mbway: mbwayDto() }), {
      status: 'open',
      failureCode: null,
      returnUrl: null,
      mbway: mbwayDto(),
    });
    await renderAppIn('/pay/pay_1', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Aprove o pagamento no seu app MB WAY' })).toBeInTheDocument();
    expect(screen.getByText('+351 91•••••78').tagName).toBe('B');
    expect(screen.getByText(/restantes para aprovar/)).toBeInTheDocument();
    expect(screen.getByText('Não feche esta página. Ela se atualiza sozinha assim que você aprovar.')).toBeInTheDocument();
  });

  it('a failed attempt says why and that nothing was charged, in Portuguese', async () => {
    serve(
      page({
        paymentMethods: ['mbway'],
        status: 'failed',
        failureCode: 'mbway_declined',
        mbway: mbwayDto({ status: 'failed', failureCode: 'mbway_declined' }),
      }),
    );
    await renderAppIn('/pay/pay_1', 'pt-BR');
    expect(await screen.findByText('O pagamento não foi concluído')).toBeInTheDocument();
    expect(screen.getByText(/Nenhum valor foi cobrado\. Você pode tentar novamente\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
  });

  it('the states of a link: not found, expired, paid, closed', async () => {
    mockApi((url) =>
      url === '/api/auth/session'
        ? { status: 401, body: { error: { code: 'unauthorized', message: 'x' } } }
        : { status: 404, body: { error: { code: 'not_found', message: 'Not found.' } } },
    );
    const nf = await renderAppIn('/pay/pay_1', 'pt-BR');
    expect(await screen.findByText('Pagamento não encontrado')).toBeInTheDocument();
    nf.unmount();
    vi.unstubAllGlobals();
    serve(page({ expiresAt: '2020-01-01T00:00:00.000Z' }));
    const ex = await renderAppIn('/pay/pay_1', 'pt-BR');
    expect(await screen.findByText('Este link de pagamento expirou')).toBeInTheDocument();
    expect(screen.getByText('Peça a Acme Online um novo link de pagamento.')).toBeInTheDocument();
    ex.unmount();
    vi.unstubAllGlobals();
    serve(page({ status: 'succeeded' }));
    await renderAppIn('/pay/pay_1', 'pt-BR');
    expect(await screen.findByText('Pagamento recebido')).toBeInTheDocument();
    expect(screen.getByText(/pagos a Acme Online\. Este pagamento já foi concluído\./)).toBeInTheDocument();
  });

  it('the page after the payment (MB WAY, with VAT): the amounts and the sentence are in Portuguese', async () => {
    serve(page({ status: 'succeeded', mbway: mbwayDto({ status: 'succeeded' }) }), {
      status: 'succeeded',
      failureCode: null,
      returnUrl: null,
      mbway: mbwayDto({ status: 'succeeded' }),
    });
    await renderAppIn('/pay/pay_1/complete', 'pt-BR');
    expect(await screen.findByRole('heading', { name: 'Pagamento aprovado' })).toBeInTheDocument();
    expect(screen.getByText(/€\s?123,00/).tagName).toBe('B');
    expect(document.body.textContent).toMatch(
      /\(incluindo €\s?23,00 de IVA\) foram pagos a Acme Online\. O vendedor pode enviar um recibo\./,
    );
  });

  it('the failure reasons are translated and never show a raw code', async () => {
    const { setActiveLocale } = await import('../../i18n');
    await setActiveLocale('pt-BR');
    for (const code of [
      'card_declined',
      'insufficient_funds',
      'expired_card',
      'mbway_declined',
      'mbway_expired',
      'something_unknown',
      null,
    ]) {
      const text = failureMessage(code);
      expect(text, String(code)).not.toMatch(/[a-z]+_[a-z]+/);
      expect(text, String(code)).not.toMatch(/^(Your|The|This|Something|MB WAY or)\b/); // English sentence starts
    }
    expect(failureMessage('card_declined')).toBe('Seu cartão foi recusado. Tente outro cartão ou fale com seu banco.');
  });
});
